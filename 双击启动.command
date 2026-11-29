#!/bin/bash
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo "未检测到 Node.js。请安装 Node.js 24 或更高版本：https://nodejs.org/"
  echo "安装完成后重新双击本脚本。"
  read -r -p "按回车关闭…" _
  exit 1
fi
if ! node -e "process.exit(Number(process.versions.node.split('.')[0])>=24?0:1)"; then
  echo "当前 Node.js 版本过低。请安装 Node.js 24 或更高版本后重试。"
  echo "修复：从 https://nodejs.org/ 安装 LTS，关闭并重新打开终端。"
  read -r -p "按回车关闭…" _
  exit 1
fi
if ! node -e "const fs=require('fs'),p=require('./package.json'),n=Object.keys({...p.dependencies,...p.devDependencies});process.exit(n.every(x=>fs.existsSync('node_modules/'+x))?0:1)"; then
  echo "依赖不完整，正在按锁文件安装 npm ci…"
  if ! npm ci; then
    echo "依赖安装失败。请检查网络、Node.js 24+ 与 npm 后重新双击；不要手动改依赖版本。"
    read -r -p "按回车关闭…" _
    exit 1
  fi
fi
LOCAL_PORT="${LOCAL_PORT:-8787}"
export LOCAL_PORT
if [ -n "$LW_NO_OPEN" ]; then
  echo "已设置 LW_NO_OPEN：启动后不自动打开浏览器。"
else
  echo "启动后将尝试打开浏览器。"
fi
echo "正在启动 http://localhost:$LOCAL_PORT"
echo "在本窗口按 Ctrl+C 即停止服务；数据保存在 local-data 目录，不会丢。"
npm run local
echo "服务已停止。"
read -r -p "按回车关闭…" _
