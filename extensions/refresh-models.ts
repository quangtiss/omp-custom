// Refreshes omp's live model catalog for one provider (or all providers).
// The web model picker has no RPC that can force discovery, so it runs this
// command and re-reads get_model_picker when prompt_result lands.
// Installed by install.sh as ~/.omp/agent/extensions/refresh-models.ts.

import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent"

export default function (pi: ExtensionAPI) {
  pi.registerCommand("refresh-models", {
    description: "Refresh the model catalog (one provider, or all)",
    handler: async (args: string, ctx: ExtensionCommandContext) => {
      const provider = String(args || "").trim().split(/\s+/)[0] || undefined
      const registry = ctx.modelRegistry
      if (typeof registry?.refresh !== "function") return

      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 60_000)
      try {
        await registry.refresh({
          allowNetwork: true,
          force: true,
          ...(provider ? { providers: [provider] } : {}),
          signal: controller.signal,
        })
      } catch {
        // RPC mode drops notices; a failed fetch leaves the previous catalog in
        // place and the picker simply re-reads it.
      } finally {
        clearTimeout(timer)
      }
    },
  })
}
