#!/bin/bash
cd ~/workspace/research/ai-game-factory/stardust-guardian
echo "serious rc3"; node tools/retest.mjs serious 40 200000 3
for rc in 0 1 2; do echo "novice rc$rc"; node tools/retest.mjs novice 40 300000 $rc; done
for m in power tempo domain mixed; do echo "build $m rc3"; node tools/retest.mjs $m 40 400000 3; done
echo ALLDONE
