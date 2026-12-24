# Phiên bản đã pin (cập nhật 2026-12-07)

| Thành phần | Phiên bản / commit | Upstream | Cài vào |
|---|---|---|---|
| rtk | 1.2.1 (brew / winget) | https://github.com/rtk-ai/rtk | `extensions/rtk.ts` (qua `rtk init -g --agent omp`) |
| graphify | graphifyy 0.9.115 (uv tool) | https://github.com/Graphify-Labs/graphify | `skills/graphify` |
| ponytail | 5.3.3, commit `ebd8654` | https://github.com/DietrichGebert/ponytail | `extensions/ponytail` (auto-discovery) |
| CLI-Anything | commit `34f5195` | https://github.com/HKUDS/CLI-Anything | `extensions/cli-anything` (copy asset) |
| skillspector | 2.12.0 (uv tool, CLI only) | https://github.com/NVIDIA/SkillSpector | ngoài repo; dùng `skillspector scan <path> --no-llm` |
| desktop-input | nội bộ, build bằng `swiftc` | — | `skills/desktop-input` + `tools/mac/*.swift` → `~/.local/bin/{vn-type,ocr}` (macOS) |
| omp-custom-update | theo `VERSION` | nội bộ | `bin/omp-custom-update` → `~/.local/bin/omp-custom-update` |
| omp-web-server | prebuilt theo `v$VERSION` + rolling `web-main` | build từ repo (GitHub Actions) | `~/.local/bin/omp-web-server`; cài/update một lệnh, không cần cargo |
| caveman (4 skill) | 5.1.0, commit `c1b12c1` | https://github.com/JuliusBrussee/caveman | `skills/{caveman,ultracave,megacave,caveman-commit}` (bỏ `caveman-help`, `caveman-review`: trùng ponytail) |
| playwright-cli | `@playwright/cli` 0.1.25 (npm) | https://github.com/microsoft/playwright | `skills/playwright-cli`; CLI do `install.sh` cài |
| gsap (8 skill) | commit `aed9cfd` | https://github.com/greensock/gsap-skills | `skills/gsap-*` |
| superpowers | 7.0.2, commit `22f0b46` | https://github.com/obra/superpowers | 10 skill trong `skills/*` + `extensions/superpowers`; đã bỏ writing/executing-plans, subagent-driven-development, test-driven-development, diagnosing-superpowers |
| taste-skill | 2.5.1, commit `952435f` | https://github.com/Leonxlnx/taste-skill | `skills/design-taste-frontend` |
| apple-design | không pin commit | https://github.com/dickwu/apple-design-skill | `skills/apple-design` (123 trang HIG + scripts); cập nhật: `npx skills update apple-design` rồi copy lại |
| pstack (16 skill) | commit `21fd23b` (2026-12-16) | https://github.com/cursor/plugins (fork `quangtiss/plugins`) | `skills/{why,blast-radius,benchmark-checklist,interrogate,show-me-your-work,tdd,hillclimb,perf-issue,shipping,trace-forensics}` + 6 `skills/principle-*` (LICENSE MIT kèm mỗi thư mục); bỏ router `poteto-mode`, `benny` automations, `setup-pstack` (Cursor-only); 4 playbook được tách thành skill riêng có frontmatter |
| omp (engine) | 19.7.0 | https://github.com/can1357/oh-my-pi | `~/.local/bin/omp` qua `omp update` (không vendor trong repo) |
| rea | rea-agents 7.0.0, commit `c9bc373` | https://github.com/morluto/rea | `skills/reverse-engineer-anything` + `config/mcp.json` (MCP server `rea`, 274 tool) |

Quy trình cập nhật:

```sh
brew upgrade rtk
uv tool upgrade graphifyy
uv tool upgrade skillspector
npm install -g @playwright/cli@latest
npm install -g rea-agents@latest
git -C ~/path/to/ponytail-clone pull
git -C ~/path/to/CLI-Anything-clone pull
git -C ~/path/to/caveman-clone pull
git -C ~/path/to/gsap-skills-clone pull
git -C ~/path/to/superpowers-clone pull
git -C ~/path/to/taste-skill-clone pull
git -C ~/path/to/plugins-clone pull   # pstack
```

Sau đó copy lại asset vào repo, đọc diff trước khi commit. Ponytail trong repo chỉ giữ `package.json`, `pi-extension/`, hai file `hooks/ponytail-*.js` cần thiết, `skills/`, `AGENTS.md`, `LICENSE`; CLI-Anything chỉ giữ asset extension, không giữ toàn bộ repo.

## Cài cục bộ, không vendor

15 skill game/Blender (`animation`, `asset-optimization`, `blender-*`, `character-*`,
`export-pipeline`, `game-development`, `materials`, `pixelfx`, `retopology`,
`rigging`, `sculpting`, `texture-workflow`, `uv-workflow`) chỉ có trên máy đang
test, **không** nằm trong repo. `install.sh` không prune `skills/`, nên cập nhật
repo không xoá chúng; đừng đưa vào commit cho tới khi chốt.
