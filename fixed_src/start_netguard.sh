#!/data/data/com.termux/files/usr/bin/bash
# Recovered Termux:Boot launcher for NetGuard (place in ~/.termux/boot/)
set -e
APP_DIR="${HOME}/networkpredict"
cd "${APP_DIR}"
source "${APP_DIR}/venv/bin/activate" 2>/dev/null || true

python3 network_data_prediction.py
tmux new-session -d -s collector "python3 network_data_collector.py"
tmux new-session -d -s guard "python3 live_deadzone_predictor.py"
tmux new-session -d -s monitor "python3 monitorAgent.py"
echo "NetGuard daemons started: tmux ls"
