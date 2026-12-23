# CrazyGames 提交文案 — Stardust Guardian

## Title
Stardust Guardian

## One-line pitch (short description)
Survive the star-tide: build an unstoppable arsenal, evolve your weapons, and slay the Eclipse Colossus at 8:00.

## Description

The last star is dying, and the swarm is coming to finish it. In Stardust Guardian you are the final keeper of the light, dropped into a deep-space arena where waves of void creatures close in from every side. Your weapons fire on their own — your job is to move, dash, and choose. Every level-up offers three upgrades: stack new weapons, multiply your damage, fire rate, projectiles and crits, and turn a desperate retreat into a walking supernova. Around the 2:30 mark a good build flips the fight completely: hundreds of kills per minute, gems vacuumed off the field, combo counter in the thousands.

Choose from 8 weapons (Stardust Cannon, Orbiting Blades, Chain Lightning, Comet Storm, Meteor Rain, Nova Pulse, Gravity Well, Scatter Prism) across 4 weapon slots and 6 multiplicative passives across 4 passive slots. Pair the right weapon with the right passive to trigger 6 evolutions with screen-clearing power. Eight enemy types keep you honest — chargers, splitters, shield-bearers immune to frontal fire, spitters, summoners and more — plus elite mini-bosses that drop treasure chests. Survive to 8:00 and the Eclipse Colossus descends: a four-skill boss fight that decides the run. Between runs, spend stardust in the permanent upgrade shop, unlock 4 rule-changing guardians, 3 difficulties, 30 unlocks and 20 achievements, and chase the endless mode. One run takes about 8 minutes; the next build is always one choice away.

## How to play / Controls
- Move: WASD or Arrow Keys
- Dash: Space (brief invincibility, clears a path)
- Choose upgrade: click a card, or press 1 / 2 / 3
- Reroll / Banish / Skip: buttons on the level-up panel (limited per run)
- Mobile: virtual joystick to move, double-tap to dash, tap cards to choose
- Goal: survive the swarm, evolve your build, kill the Eclipse Colossus at 8:00

## Category suggestion
Primary: Action
Secondary: Survival / .io-style arena (single-player, Vampire Survivors-like)
Also fits: Arcade, Shooting

## Tags (10)
survival, arena, roguelite, vampire-survivors-like, bullet-heaven, upgrades, evolution, boss-fight, space, dash

## Target age
12+ (cartoon fantasy violence, no gore, no gambling mechanics)

## Submission notes (internal, not for the form)
- Build: stardust-guardian-crazygames.zip — index.html at zip root, 228 files, 8.0 MB zipped / 9.15 MB unzipped (limits: ≤50 MB initial download, ≤1500 files). OK.
- Covers: covers/cover-1920x1080.png, covers/cover-800x1200.png, covers/cover-512x512.png
- Basic Launch: no CrazyGames SDK integrated yet. In-game rewarded-ad buttons auto-fall back to "share result card" (downloads a PNG + copies text) and still grant revive / double stardust, so there are no dead buttons. For Full Launch, integrate CrazyGames SDK (ad.requestAd('rewarded') + gameplayStart/gameplayStop) — adapter already stubbed in src/ui/ads.ts.
- Known flag: in-game UI text is currently Chinese; English title/description above. Consider EN localization before Full Launch QA.
- Telemetry: game sends anonymous run events (fetch keepalive) to our own Supabase endpoint for balancing. No personal data.
