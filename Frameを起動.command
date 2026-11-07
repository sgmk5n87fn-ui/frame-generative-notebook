#!/bin/zsh
cd "${0:A:h}"
if [[ -d "release/mac-arm64/Frame.app" ]]; then
  open "release/mac-arm64/Frame.app"
elif [[ -d "release/mac/Frame.app" ]]; then
  open "release/mac/Frame.app"
else
  export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
  npm run desktop
fi
