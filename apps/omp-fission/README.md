# omp-fission (desktop)

Native desktop UI for omp, built with Rust + Fission. Lives in this repo so the
custom config and the desktop app ship together; the app itself is optional.

## Build

```sh
cd apps/omp-fission
cargo build --release          # binary: target/release/omp-fission
```

macOS bundle + zip:

```sh
./scripts/build-fission.sh     # from the repo root -> dist/omp-fission-macos-<arch>.zip
```

## Requirements

| OS | Runtime | Build |
|---|---|---|
| macOS 13+ | none | Rust + Xcode Command Line Tools |
| Linux x86_64 | Vulkan/OpenGL, fontconfig | Rust, pkg-config, libxkbcommon, Wayland/X11 headers |
| Windows 10+ | none | Rust (MSVC) |

The app spawns `omp` from PATH (it also looks in `~/.local/bin`, Homebrew paths,
and `%LOCALAPPDATA%\\omp` on Windows). Release artifacts are built by
`.github/workflows/desktop.yml`.

## Updates

The app checks the repo's `VERSION` at launch and every 6 hours. When a newer
version exists, a “Cập nhật” pill appears in the top bar; it runs
`omp-custom-update` and relaunches. Disable checks with
`OMP_CUSTOM_NO_UPDATE_CHECK=1`.
