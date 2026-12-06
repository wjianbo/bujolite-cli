#!/usr/bin/env bash
# Manual acceptance launcher for the pinned, isolated DevTerm A06 test kit.
set -eu

usage() {
  cat <<'HELP'
Usage: bash devterm-manual.sh [--check | --help]
Run in a new terminal on the DevTerm. Each session creates a fresh test journal.
--check verifies the isolated binary and tools without creating data or syncing.
HELP
}
if [[ "${BASH_SOURCE[0]}" != "$0" ]]; then
  printf '请直接运行脚本，不要 source。\n' >&2
  return 1
fi
case "${1:-}" in
  --help|-h) usage; exit 0 ;;
  --check|'') ;;
  *) usage >&2; exit 2 ;;
esac
[[ $# -le 1 ]] || { usage >&2; exit 2; }
[[ "$(uname -m)" == aarch64 ]] || { printf '此验收包需要 Linux ARM64。\n' >&2; exit 1; }
kit_home="$(cd -- "$(dirname -- "$(readlink -f -- "$0")")" && pwd -P)"
test_bin="$kit_home/fixed-dfee7cf/bujo-linux-arm64"
node_bin="$kit_home/node-v22.22.2-linux-arm64/bin"
expected_sha=976c9b01ded1920e88e6cc2c137a1330ec094453dfbebf30a72779bc4ded9597
[[ -x "$test_bin" ]] || { printf '找不到隔离测试二进制：%s\n' "$test_bin" >&2; exit 1; }
actual_sha="$(sha256sum -- "$test_bin")"
[[ "${actual_sha%% *}" == "$expected_sha" ]] || { printf '测试二进制校验失败，停止。\n' >&2; exit 1; }
export PATH="$node_bin:$PATH"
if [[ "${1:-}" == --check ]]; then
  printf 'ARM64、独立二进制 SHA256：OK\n'
  if command -v node >/dev/null; then node --version; else printf 'Node 不可用；离线 TUI 仍可测试。\n'; fi
  if command -v git >/dev/null; then git --version; else printf 'Git 不可用；SSH 同步不能测试。\n'; fi
  exit 0
fi
[[ -t 0 && -t 1 ]] || { printf '请在 DevTerm 的交互终端运行；SSH 操作可用 ssh -t，但屏幕/键盘/IME 需本机确认。\n' >&2; exit 1; }

# Only the fresh child directory is a journal root; never inherit a paired root.
unset BUJOLITE_DIR BUJOLITE_GITHUB_SSH BUJOLITE_GITHUB_REPO BUJOLITE_GITHUB_TOKEN
BUJOLITE_DIR="$(mktemp -d "$kit_home/manual.XXXXXX")"
export BUJOLITE_DIR
chmod 700 "$BUJOLITE_DIR"
export GIT_SSH_COMMAND='ssh -oBatchMode=yes -oStrictHostKeyChecking=yes -oConnectTimeout=10 -oServerAliveInterval=5 -oServerAliveCountMax=2'
export GIT_AUTHOR_NAME='BujoLite synthetic test' GIT_COMMITTER_NAME='BujoLite synthetic test'
export GIT_AUTHOR_EMAIL='bujolite-test@example.invalid' GIT_COMMITTER_EMAIL='bujolite-test@example.invalid'
session_id="$(date +%Y%m%d-%H%M%S)"

show_checklist() {
  cat <<HELP
1. 屏幕：输入 . 中文 日本語 • × ○ – ★ › ▏；检查缺字、宽度、选中行和光标。
2. 实体键盘/IME：实际输入并选择/取消中日文候选；Enter 不重复，Backspace 正常。
   a 新增，Enter 保存并继续，Esc 取消；e 编辑，Space 切换；d→n/y 取消/确认删除。
   方向键选择/换日，t 今天，q 退出。长行文件应完整；当前 UI 不自动换行。
3. 真实断网：先选 2 联网同步成功，再手动断网，选 1 新增并保存：
   . MANUAL-OFFLINE-$session_id
   q 退回菜单，再选 1 确认重开仍在；选 2 应失败。
   恢复网络后选 2 两次，确认记录恰好一次。脚本不会切断或更改网络。
完成每项记录 PASS/FAIL；IME 未配置就记录未配置，不自动安装。
HELP
}

printf '\n测试目录：%s\n每次运行都是新根；退出菜单后环境自动结束，数据保留。\n' "$BUJOLITE_DIR"
while true; do
  printf '\n1 离线 TUI（q 返回菜单）\n2 同步合成仓库 A\n3 显示人工清单\n4 显示测试目录\nq 结束本轮\n'
  if ! IFS= read -r -p '> ' choice; then break; fi
  case "$choice" in
    1)
      # Launch without any repository/token variables; the editor is offline.
      if env -u BUJOLITE_GITHUB_SSH -u BUJOLITE_GITHUB_REPO -u BUJOLITE_GITHUB_TOKEN "$test_bin"; then :
      else printf 'TUI 退出异常，请保留本轮测试目录。\n' >&2; fi
      ;;
    2)
      if ! command -v node >/dev/null || ! command -v git >/dev/null; then
        printf '同步需要 Node 和 Git；未安装任何依赖。\n' >&2
        continue
      fi
      printf '仅同步：wjianbo/bujolite-test-data（合成仓库 A）\n'
      if BUJOLITE_GITHUB_SSH=git@github.com:wjianbo/bujolite-test-data.git "$test_bin" sync; then
        printf '同步完成。断网恢复后请再同步一次检查幂等。\n'
      else
        sync_status=$?
        printf '同步未完成（退出码 %s）；测试根保留，可恢复网络后重试。\n' "$sync_status" >&2
      fi
      ;;
    3) show_checklist ;;
    4) printf 'BUJOLITE_DIR=%s\n二进制=%s\n' "$BUJOLITE_DIR" "$test_bin" ;;
    q|Q) break ;;
    *) printf '请输入 1、2、3、4 或 q。\n' ;;
  esac
done
printf '本轮结束。保留测试目录：%s\n' "$BUJOLITE_DIR"
