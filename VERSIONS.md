# Phiên bản đã pin (cập nhật 2026-11-27)

| Thành phần | Phiên bản / commit | Upstream | Cài vào |
|---|---|---|---|
| rtk | 1.2.1 (brew / winget) | https://github.com/rtk-ai/rtk | `extensions/rtk.ts` (qua `rtk init -g --agent omp`) |
| graphify | graphifyy 0.9.115 (uv tool) | https://github.com/Graphify-Labs/graphify | `skills/graphify` |
| ponytail | 5.3.3, commit `ebd8654` | https://github.com/DietrichGebert/ponytail | `extensions/ponytail` (auto-discovery) |
| CLI-Anything | commit `34f5195` | https://github.com/HKUDS/CLI-Anything | `extensions/cli-anything` (copy asset) |
| skillspector | 2.12.0 (uv tool, CLI only) | https://github.com/NVIDIA/SkillSpector | ngoài repo; dùng `skillspector scan <path> --no-llm` |
| desktop-input | nội bộ, build bằng `swiftc` | — | `skills/desktop-input` + `tools/mac/*.swift` → `~/.local/bin/{vn-type,ocr}` (macOS) |
| omp-custom-update | theo `VERSION` | nội bộ | `bin/omp-custom-update` → `~/.local/bin/omp-custom-update` |
| caveman (4 skill) | 5.1.0, commit `c1b12c1` | https://github.com/JuliusBrussee/caveman | `skills/{caveman,ultracave,megacave,caveman-commit}` (bỏ `caveman-help`, `caveman-review`: trùng ponytail) |
| superpowers | 7.0.2, commit `22f0b46` | https://github.com/obra/superpowers | 10 skill trong `skills/*` + `extensions/superpowers`; đã bỏ writing/executing-plans, subagent-driven-development, test-driven-development, diagnosing-superpowers |
| apple-design | không pin commit | https://github.com/dickwu/apple-design-skill | `skills/apple-design` (123 trang HIG + scripts); cập nhật: `npx skills update apple-design` rồi copy lại |

Quy trình cập nhật:

```sh
brew upgrade rtk
uv tool upgrade graphifyy
uv tool upgrade skillspector
git -C ~/path/to/ponytail-clone pull
git -C ~/path/to/CLI-Anything-clone pull
```

Sau đó copy lại asset vào repo, đọc diff trước khi commit. Ponytail trong repo chỉ giữ `package.json`, `pi-extension/`, hai file `hooks/ponytail-*.js` cần thiết, `skills/`, `AGENTS.md`, `LICENSE`; CLI-Anything chỉ giữ asset extension, không giữ toàn bộ repo.
