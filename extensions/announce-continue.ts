// Continue a turn that ended on a trailing announcement instead of the work.
//
// The built-in recovery (features.unexpectedStopDetection=smart) asks a judge
// model, which rates short announcements like "Xong. Verify:" as a finished
// reply; a TTSR rule only sees the stream, so a trailing line after paragraphs
// never matches it. This hook reads the finished message instead: no model call,
// no mid-stream abort.
const MAX_RETRIES = 2

function textOf(message: any): string {
  const blocks = Array.isArray(message?.content) ? message.content : []
  return blocks.filter((b: any) => b?.type === "text").map((b: any) => b.text ?? "").join("").trim()
}

// A completed reply ends a sentence. What is left hanging is either a colon
// heading ("Xong. Verify:") or a sentence promising the next step.
// Asking permission is not a cut: steering it would do the work the user has
// not allowed yet (commit, delete, publish).
const ASKS = /\b(?:say the word|shall i|should i|may i|want me to|if you(?:'d| would)? (?:like|want)|let me know|nếu bạn muốn|cho tôi biết)\b/i

export function announces(text: string): boolean {
  if (!text) return false
  if (/```[\s\S]*```\s*$/.test(text)) return false
  const last = text.split("\n").map((l) => l.trim()).filter(Boolean).at(-1) ?? ""
  if (!last || ASKS.test(last)) return false
  if (last.endsWith(":") || last.endsWith("：")) return true
  return /(?:I'll|I will|Let me|Giờ|Now,? (?:I|let me))\s+\w[^\n]{0,110}\.$/.test(last)
}

export default function (pi: any) {
  let retries = 0
  const handled = new WeakSet<object>()

  pi.on("agent_end", async (event: any) => {
    const messages = Array.isArray(event?.messages) ? event.messages : []
    const last = [...messages].reverse().find((m: any) => m?.role === "assistant")
    if (!last || handled.has(last)) return
    if (last.stopReason !== "stop") { retries = 0; return }
    const text = textOf(last)
    // A real completion resets the budget; an announcement spends it.
    if (!announces(text)) { retries = 0; return }
    if (retries >= MAX_RETRIES) { retries = 0; return }
    handled.add(last)
    retries += 1
    const tail = text.split("\n").map((l) => l.trim()).filter(Boolean).at(-1)!.slice(-90)
    try {
      await pi.sendMessage(
        { customType: "announce-continue", display: false, content: [{ type: "text", text:
          `You ended by announcing the next step ("${tail}") but stopped. Do that work now, in this same turn. Never end a turn on an announcement.` }] },
        { deliverAs: "steer", triggerTurn: true },
      )
    } catch { retries = 0 }
  })
}
