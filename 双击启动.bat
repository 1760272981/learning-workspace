@echo off
chcp 936 >nul
title Learning Workspace 本地壳
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo 未检测到 Node.js。请先安装 LTS 版：https://nodejs.org/
  echo 安装完成后重新双击本脚本。
  pause
  exit /b 1
)
if not exist node_modules (
  echo 首次运行，正在安装依赖…
  call npm install
  if errorlevel 1 (
    echo 依赖安装失败，请检查网络后重新双击本脚本。
    pause
    exit /b 1
  )
)
echo 正在启动，浏览器会自动打开 http://localhost:8787
echo 关闭本窗口或按 Ctrl+C 即停止服务；数据保存在 local-data 目录，不会丢。
call npm run local
echo 服务已停止。
pause