// Tells the CLI when the omp-custom repo has a newer version.
// Installed by install.sh as ~/.omp/agent/extensions/update-check.ts.
// Disable with OMP_CUSTOM_NO_UPDATE_CHECK=1.

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent"
import { existsSync } from "node:fs"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"

const RAW = "https://raw.githubusercontent.com/quangtiss/omp-custom/main"
const CHECK_EVERY_MS = 12 * 60 * 60 * 1000
// Keep reminding while an update is pending, even after the user ignored it.
const RENOTIFY_MS = 24 * 60 * 60 * 1000

function agentDir(): string {
  return (
    process.env.OMP_AGENT_DIR ||
    process.env.PI_CODING_AGENT_DIR ||
    join(homedir(), ".omp", "agent")
  )
}

function newer(a: string, b: string): boolean {
  const pa = a.replace(/^v/, "").split(/[.+-]/).slice(0, 3).map((n) => parseInt(n, 10) || 0)
  const pb = b.replace(/^v/, "").split(/[.+-]/).slice(0, 3).map((n) => parseInt(n, 10) || 0)
  for (let i = 0; i < 3; i++) {
    const x = pa[i] ?? 0
    const y = pb[i] ?? 0
    if (x !== y) return x > y
  }
  return false
}

async function installedVersion(): Promise<string | null> {
  try {
    // Strip a UTF-8 BOM left by older Windows PowerShell installs.
    const raw = await readFile(join(agentDir(), ".omp-custom.json"), "utf8")
    const j = JSON.parse(raw.replace(/^\uFEFF/, ""))
    return typeof j.version === "string" ? j.version : null
  } catch {
    return null
  }
}

async function latestVersion(): Promise<string | null> {
  try {
    const res = await fetch(`${RAW}/VERSION`, { signal: AbortSignal.timeout(8000) })
    if (!res.ok) return null
    const v = (await res.text()).trim()
    return v || null
  } catch {
    return null
  }
}

export default function (pi: ExtensionAPI) {
  pi.on("session_start", async (_event, ctx: any) => {
    if (process.env.OMP_CUSTOM_NO_UPDATE_CHECK === "1") return
    const cacheFile = join(agentDir(), "cache", "omp-custom-update.json")
    let cache: any = {}
    try {
      cache = JSON.parse(await readFile(cacheFile, "utf8"))
    } catch {}

    const fresh = Date.now() - (cache.checked_at || 0) < CHECK_EVERY_MS
    if (!fresh) {
      const previous = cache
      cache = {
        checked_at: Date.now(),
        latest: await latestVersion(),
        installed: await installedVersion(),
        // Preserve the reminder clock so a 12h check cannot become spam.
        notified: previous.notified,
        notified_at: previous.notified_at,
      }
      try {
        await mkdir(join(agentDir(), "cache"), { recursive: true })
        await writeFile(cacheFile, JSON.stringify(cache))
      } catch {}
    }

    if (cache.latest && cache.installed && newer(cache.latest, cache.installed)) {
      const neverTold = cache.notified !== cache.latest
      const staleReminder = Date.now() - (cache.notified_at || 0) >= RENOTIFY_MS
      if (neverTold || staleReminder) {
        cache.notified = cache.latest
        cache.notified_at = Date.now()
        try {
          await writeFile(cacheFile, JSON.stringify(cache))
        } catch {}
        ctx?.ui?.notify?.(
          `omp-custom ${cache.latest} có bản cập nhật (đang dùng ${cache.installed}). ` +
            `Cập nhật bằng /update hoặc chạy: omp-custom-update`,
          "info"
        )
      }
    }
  })

  pi.registerCommand("update", {
    description: "Cập nhật engine omp, omp-custom và omp-web trong một lệnh",
    handler: async (_args: string, ctx: any) => {
      ctx?.ui?.notify?.("Đang cập nhật omp, omp-custom và omp-web…", "info")
      const timeout = 600_000
      const isWin = process.platform === "win32"
      const localPs1 = join(process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local"), "omp", "omp-custom-update.ps1")
      const localSh = join(process.env.OMP_CUSTOM_BIN_DIR || join(homedir(), ".local/bin"), "omp-custom-update")
      const directCmd = isWin
        ? (existsSync(localPs1) ? "powershell" : "omp-custom-update")
        : (existsSync(localSh) ? localSh : "omp-custom-update")
      const directArgs = isWin && existsSync(localPs1)
        ? ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", localPs1, "--quiet"]
        : ["--quiet"]
      let result = await pi
        .exec(directCmd, directArgs, { timeout })
        .catch(() => null)
      if (!result || result.code !== 0) {
        const [cmd, args] =
          isWin
            ? [
                "powershell",
                [
                  "-NoProfile",
                  "-ExecutionPolicy",
                  "Bypass",
                  "-Command",
                  "$ErrorActionPreference='Stop'; & ([scriptblock]::Create((irm https://raw.githubusercontent.com/quangtiss/omp-custom/main/bin/omp-custom-update.ps1))) --quiet",
                ],
              ]
            : [
                "sh",
                [
                  "-c",
                  "URL=https://raw.githubusercontent.com/quangtiss/omp-custom/main/install.sh; " +
                    "if command -v curl >/dev/null 2>&1; then curl -fsSL \"$URL\" | sh; " +
                    "elif command -v wget >/dev/null 2>&1; then wget -qO- \"$URL\" | sh; " +
                    "else echo 'Cần curl hoặc wget' >&2; exit 1; fi && omp update",
                ],
              ]
        result = await pi.exec(cmd as string, args as string[], { timeout }).catch(() => null)
      }
      if (result && result.code === 0) {
        ctx?.ui?.notify?.("Đã cập nhật omp, omp-custom và omp-web. Khởi động lại omp để áp dụng.", "info")
      } else {
        ctx?.ui?.notify?.("Cập nhật thất bại — chạy `omp-custom-update` trong terminal.", "error")
      }
    },
  })
}
