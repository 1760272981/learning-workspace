#!/bin/bash
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo "未检测到 Node.js。请先安装 LTS 版：https://nodejs.org/"
  echo "安装完成后重新双击本脚本。"
  read -r -p "按回车关闭…" _
  exit 1
fi
if [ ! -d node_modules ]; then
  echo "首次运行，正在安装依赖…"
  if ! npm install; then
    echo "依赖安装失败，请检查网络后重新双击本脚本。"
    read -r -p "按回车关闭…" _
    exit 1
  fi
fi
echo "正在启动，浏览器会自动打开 http://localhost:8787"
echo "在本窗口按 Ctrl+C 即停止服务；数据保存在 local-data 目录，不会丢。"
npm run local
echo "服务已停止。"
read -r -p "按回车关闭…" _