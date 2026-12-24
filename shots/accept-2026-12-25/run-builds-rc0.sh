#!/bin/bash
cd ~/workspace/research/ai-game-factory/stardust-guardian
for m in power tempo domain mixed; do echo "build $m rc0"; node tools/retest.mjs $m 40 400000 0; done
echo ALLDONE
