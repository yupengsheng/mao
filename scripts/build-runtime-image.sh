#!/usr/bin/env bash
# 构建 Mao 用户运行时容器镜像 mao-runtime:<tag>（技术方案 §6 部署）。
#
# 前置：宿主机已安装 Docker；在仓库根目录执行。
# 依赖来源 = backend-ts/package-lock.json（npm ci --omit=dev）；构建时写入 lock 指纹 label，
# 后端 precheck 用它判断镜像是否与当前代码依赖对齐。镜像内 Node 版本由 FROM 固定（node:22），
# 宿主机 Node 升级后必须同步重建镜像。镜像另内置 Chrome / lark-cli / Python 库 / 简体中文字形，
# 可用 INSTALL_CHROME=0 等环境变量关闭（见 Dockerfile.runtime）。
#
# 用法：
#   bash scripts/build-runtime-image.sh                  # 构建并更新 mao-runtime:latest
#   bash scripts/build-runtime-image.sh <tag>            # 只构建 <tag>，不改动 latest
#   bash scripts/build-runtime-image.sh <tag> --tag-latest  # 构建 <tag> 并同步 latest
#   bash scripts/build-runtime-image.sh --print-deps-hash   # 只打印 lock 指纹（不依赖 Docker）
#
# 部署自动对齐用 scripts/align-runtime-image.sh：它先构建临时 tag、冒烟通过后才切 latest。
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LOCKFILE="${ROOT_DIR}/backend-ts/package-lock.json"
IMAGE="${MAO_RUNTIME_IMAGE:-mao-runtime}"

sha256_hex() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print $1}'
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" | awk '{print $1}'
  elif command -v openssl >/dev/null 2>&1; then
    openssl dgst -sha256 "$1" | awk '{print $NF}'
  else
    echo "错误：需要 sha256sum、shasum 或 openssl 计算依赖指纹" >&2
    return 1
  fi
}

if [[ ! -f "${LOCKFILE}" ]]; then
  echo "错误：缺少 ${LOCKFILE}" >&2
  exit 1
fi

DEPS_HASH="$(sha256_hex "${LOCKFILE}" | cut -c1-16)"

# 供后端单测对拍；不依赖 Docker，也不产生镜像。
TAG="latest"
TAG_SET=0
TAG_LATEST=0
PRINT_HASH=0

usage() {
  cat <<'EOF'
用法：
  bash scripts/build-runtime-image.sh                     # 构建并更新 mao-runtime:latest
  bash scripts/build-runtime-image.sh <tag>               # 只构建 <tag>，不改动 latest
  bash scripts/build-runtime-image.sh <tag> --tag-latest  # 构建 <tag> 并同步 latest
  bash scripts/build-runtime-image.sh --print-deps-hash   # 只打印 lock 指纹（不依赖 Docker）

部署自动对齐用 scripts/align-runtime-image.sh：它先构建临时 tag、冒烟通过后才切 latest。
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --print-deps-hash) PRINT_HASH=1 ;;
    --tag-latest) TAG_LATEST=1 ;;
    -h|--help) usage; exit 0 ;;
    --*)
      echo "错误：未知参数 $1" >&2
      usage >&2
      exit 2
      ;;
    *)
      if (( TAG_SET )); then
        echo "错误：只能指定一个 tag（已指定 ${TAG}，又收到 $1）" >&2
        exit 2
      fi
      TAG="$1"
      TAG_SET=1
      ;;
  esac
  shift
done

if (( PRINT_HASH )); then
  echo "${DEPS_HASH}"
  exit 0
fi

if [[ -z "${TAG}" ]]; then
  echo "错误：tag 不能为空" >&2
  exit 2
fi

if ! command -v docker >/dev/null 2>&1; then
  echo "错误：未检测到 docker 命令，请先安装 Docker" >&2
  exit 1
fi

# 镜像源与内置能力：默认国内源、能力全开；均可用同名环境变量覆盖（见 Dockerfile.runtime）。
# 海外构建机可传 APT_MIRROR=deb.debian.org / NPM_REGISTRY=https://registry.npmjs.org /
# PIP_INDEX_URL=https://pypi.org/simple PIP_TRUSTED_HOST=pypi.org。
APT_MIRROR="${APT_MIRROR:-mirrors.aliyun.com}"
NPM_REGISTRY="${NPM_REGISTRY:-https://registry.npmmirror.com}"
PIP_INDEX_URL="${PIP_INDEX_URL:-https://mirrors.cloud.tencent.com/pypi/simple/}"
PIP_TRUSTED_HOST="${PIP_TRUSTED_HOST:-mirrors.cloud.tencent.com}"
INSTALL_CHROME="${INSTALL_CHROME:-1}"
CHROME_DEB_URL="${CHROME_DEB_URL:-https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb}"
PLAYWRIGHT_CLI_VERSION="${PLAYWRIGHT_CLI_VERSION:-latest}"
INSTALL_LARK_CLI="${INSTALL_LARK_CLI:-1}"
LARK_CLI_VERSION="${LARK_CLI_VERSION:-1.0.101}"
LARK_CLI_BASE_URL="${LARK_CLI_BASE_URL:-https://registry.npmmirror.com/-/binary/lark-cli}"
INSTALL_PYTHON_LIBS="${INSTALL_PYTHON_LIBS:-1}"
INSTALL_PYTHON_DATA="${INSTALL_PYTHON_DATA:-1}"
INSTALL_CJK_SC_FONT="${INSTALL_CJK_SC_FONT:-1}"

echo "构建 ${IMAGE}:${TAG}（deps-hash=${DEPS_HASH}, apt=${APT_MIRROR}, npm=${NPM_REGISTRY}）"

docker build \
  --label "org.mao.runtime.deps-hash=${DEPS_HASH}" \
  --build-arg APT_MIRROR="${APT_MIRROR}" \
  --build-arg NPM_REGISTRY="${NPM_REGISTRY}" \
  --build-arg PIP_INDEX_URL="${PIP_INDEX_URL}" \
  --build-arg PIP_TRUSTED_HOST="${PIP_TRUSTED_HOST}" \
  --build-arg INSTALL_CHROME="${INSTALL_CHROME}" \
  --build-arg CHROME_DEB_URL="${CHROME_DEB_URL}" \
  --build-arg PLAYWRIGHT_CLI_VERSION="${PLAYWRIGHT_CLI_VERSION}" \
  --build-arg INSTALL_LARK_CLI="${INSTALL_LARK_CLI}" \
  --build-arg LARK_CLI_VERSION="${LARK_CLI_VERSION}" \
  --build-arg LARK_CLI_BASE_URL="${LARK_CLI_BASE_URL}" \
  --build-arg INSTALL_PYTHON_LIBS="${INSTALL_PYTHON_LIBS}" \
  --build-arg INSTALL_PYTHON_DATA="${INSTALL_PYTHON_DATA}" \
  --build-arg INSTALL_CJK_SC_FONT="${INSTALL_CJK_SC_FONT}" \
  -f "${ROOT_DIR}/Dockerfile.runtime" \
  -t "${IMAGE}:${TAG}" \
  "${ROOT_DIR}"

# latest 是部署切流点：自定义 tag 默认不改动它，避免构建窗口内新建容器拿到
# 「新镜像 + 旧后端」的组合；部署对齐请用 scripts/align-runtime-image.sh。
if [[ "${TAG}" == "latest" ]]; then
  echo "完成：${IMAGE}:latest（deps-hash=${DEPS_HASH}）"
elif (( TAG_LATEST )); then
  docker tag "${IMAGE}:${TAG}" "${IMAGE}:latest"
  echo "完成：${IMAGE}:${TAG}（deps-hash=${DEPS_HASH}，已同步 tag ${IMAGE}:latest）"
else
  echo "完成：${IMAGE}:${TAG}（deps-hash=${DEPS_HASH}，未改动 ${IMAGE}:latest）"
fi
