# Archduke house rules

The current implementation and the rules below include the approved changes to ARCHDUKE_BUILD_PROMPT.md. The optional PDF does not override them.

## The game

2–6 players, stable clockwise seating, four rounds. Deal four hidden cards in a two-row grid. Host Start deals the first hands immediately. After each deal, each player privately reveals two distinct cards in their own hand. Click a card to reveal it once. Each flip takes 360 ms, holds the card face up for two seconds, then takes 360 ms to close. Click a revealed card again to close it early. Space chooses the bottom two together. If one card was already chosen, Space uses the remaining choice on the first unviewed bottom card from the left. Once both cards are chosen, Space closes any still showing. Closing a card leaves its choice spent. Other players receive no private faces. Refresh never restarts the sequence; room pauses freeze its remaining time. The initial discard opens play once every player’s closing flip has finished. First round starts randomly; later rounds start with the previous last-place player.

The 104-card deck: −3 ×2, 0 ×4, each 1–10 ×8, 11 ×6, 12 ×8, 13 ×4. Physical cards are never duplicated. Each round shuffles the whole deck independently.

## Turns and matching

The next player's turn starts when the server accepts a draw. A draw-pile card can replace an occupied own slot or go directly to discard. A discard-pile card MUST replace. The displaced card is revealed only after commitment. Direct discards never trigger effects.

Any player can attempt to match their own cards during live play, including the last turn owner and Archduke caller. An attempt can succeed while the opportunity is open. Once the next player draws from either pile, attempts against that opportunity are late. Matching is equality plus 0↔13. Hands of four or fewer retain their four base positions when matching leaves a hole. Penalty/Give cards fill empty base positions in the existing deal order (top-left, bottom-left, top-right, bottom-right) before adding overflow. Before each accepted removal, count the occupied cards. Above four, compact only the affected row, then move the longer row’s rightmost card to the shorter row’s right end only while their counts differ by more than one. Either row may retain the odd extra card. A 5→4 removal finishes as a balanced 2×2 grid; each later removal starts in stable-slot mode and leaves a hole, including removals in the same batch. Added overflow cards append to the shorter row (top on ties). Stable storage identities and occupancy revisions prevent a stale click from selecting a shifted neighbor. Replacements and Swaps retain the selected positions. Multi-card submissions process ordered distinct slots, preserving valid matches in a mixed batch.

One matching window starts at each ordinary discard and the initial discard. Successful matches do not start a new one. Each distinct incorrectly or too-late attempted card incurs one unknown draw-pile penalty card. A mixed batch removes correct matches and retains each wrong card with its own penalty. A new intentional attempt with a previously failed card incurs another penalty. Both incorrect and late attempted cards reveal their actual value, shake, and return face down before their unknown penalty card flies into the hand. The server reserves the penalty immediately; this independent presentation never delays other gameplay. A match arriving after the next accepted draw but before a new normal discard is late. Older windows, changed occupant revisions, malformed selections, paused commands, and duplicates are rejected/deduplicated without fresh penalties. Client timestamps do not override server arrival order.

## Special cards

Only a card leaving a grid through replacement or successful matching triggers:

- **1 Give:** add a draw-pile card face down to another eligible player. Neither person sees its face.
- **11 Swap:** exchange occupied slots in two DIFFERENT eligible players' grids, without revelation. Actor may be one of them.
- **12 Peek:** actor privately inspects one eligible slot for three seconds, with an immediate second click to close early.

The server keeps per-player, per-round memory only for 11 and 12 cards that player has actually seen in their own hand: an opening reveal, a card picked up from either pile, a private Peek of an own card, or an invalid-match reveal. Cards are removed from that memory when they leave or are swapped out, and all memory clears between rounds.

That memory disambiguates own-card clicks during Peek and Swap. Clicking a previously seen own card that matches the discard performs a match, keeps the current effect pending, and queues the newly matched effect. Clicking an unseen own card uses it as the Peek target or first Swap endpoint, even when its hidden value also matches. If a Swap starts with another player's card, the following own-card click completes the Swap regardless of memory. Opponent Peeks flip the selected card in place at its normal hand size.

Effects resolve FIFO, owned by the player whose grid supplied the card. Matching remains open and appends new effects. Only the head actor can target or Skip. No legal target/supply means automatic skip with explanation. Targets and occupancy revisions are checked when submitted.

## Timing and Archduke

A committed turn-ending discard opens matching immediately. The next player can draw from either pile 0.8 seconds after the discard lands on their computer, or 0.9 seconds after it lands on their phone or tablet. The server uses the later of the scheduled landing and receipt of that player’s landing confirmation. Older clients use the scheduled landing. The room serializes commands in server receive/processing order: a match processed first resolves atomically; an accepted draw closes that exact window before taking its card. Later matches against that closed window incur one penalty per distinct card. Obsolete windows never match against a newer discard. Action IDs deduplicate retries, and monotonically increasing room sequence numbers order published state. Required specialty actions, reshuffles, and disconnect pauses still block draws. The legacy MATCH_DELAY_MS configuration is accepted for compatibility but no longer delays drawing.

After completing either kind of legal ordinary turn and resolving required effects, the turn owner may call Archduke before the next draw. Caller immunity starts atomically: no Give recipient, no Swap endpoint, and no Peek target may involve the caller. Caller can still match and receive matching penalties.

Every OTHER player gets exactly one final normal turn in clockwise order. After the last discard lands and required effects resolve, everyone has three seconds to match before hands are revealed and scored. Ordinary matches and penalties keep the same deadline. A new required effect suspends the countdown and starts a fresh three seconds when resolved.

Any player reaching zero cards immediately ends the CURRENT ROUND, including in the middle of a batch/effect chain. Remaining batch cards, queued effects and future gameplay stop. Zero is not an automatic win: negative sums can beat it.

## Scores

Before placements, if the caller's sum exceeds anyone else's, add exactly one draw-pile card to the caller. Determine this from pre-penalty sums; tied minimum gets none. Even a negative penalty counts numerically. No special effect is triggered.

Rank by lower hand sum, then fewer cards, then lower single card, then lower temporary tie-break card. Repeat draws among still-tied players; tie-break cards return between passes and never change sums. Insufficient central supply uses a disclosed random ordering fallback. Placements are unique 1 through player count.

Each browser independently reviews the revealed round hands, then clicks Next to see the podium. In rounds one through three, Next on the podium returns that player to the Ready table. The last Ready immediately deals the next round. Participants can press Space once for each of the two Next buttons, Ready and the opening reveal. After four rounds, add each player's FOUR PLACEMENTS; lowest total wins, with shared victory for equal totals. Round four has the same round podium as earlier rounds. Next on that podium opens the final scoreboard, ordered by cumulative score with shared places for ties. New Game closes only that player’s results. Each participant can review at their own pace and reconnect to the same screen. All connected participants must ready, then the host explicitly starts a new four-round match. Room identity, invite and reconnect credentials persist. Host Exit abandons the match for everyone and performs the same lobby reset; old match commands cannot affect the next game. Late arrivals remain waiting until that reset and are never added to an ongoing match.

## Supply and disconnect defaults

Removing the final normal draw card sets an authoritative pending-refill flag and leaves the draw pile empty for the player's entire decision. Resolving that draw commits either the drawn card or the displaced hand card to discard. Only then is a synchronized reshuffle scheduled, after that existing discard movement settles. The newly discarded top stays stationary and becomes the sole protected discard; every card beneath it enters the existing server-side Fisher–Yates shuffle. Hands, held cards and temporary tie-break cards never enter the pool. A separate card-back sequence takes about 2–3 seconds; conflicting commands wait until its server deadline. The accepted resolution advances the turn exactly once; reshuffling never advances it. Matching-window identity is preserved and protected eligibility deadlines pause during the barrier. Mandatory Give, penalty and tie-break draws reuse the helper; batches resume in order without repeating completed draws. Late penalties owed while a final draw is held wait for its resolution before refill. Action IDs remain deduplicated across reconnects; a saved reshuffle retains its identity, private card order and remaining duration. With no buried discards, the deck stays empty. Unavailable optional draws/Gives remain unavailable; a mandatory penalty with genuinely exhausted supply uses the existing No cards available pause and host redeal without new placements. The redeal uses the normal starter rule.

Confirmed disconnect pauses an active round and freezes remaining logical durations. The 60-second grace does not make an automatic move or abort. Once all seats reconnect, the server resumes automatically after a two-second countdown. If host disconnects, administrative control moves to the next connected seat. A second tab takes over a seat without making another player.

## Deliberate differences from the PDF

Up to six players; four rounds; zero cards ends only the current round; 0↔13 matching; forced discard-pile replacement; exactly one incorrect-call card; full caller immunity; server-ordered draws and matches after the draw delay; one matching penalty per distinct wrong or late card attempt. Additional defaults: call after either legal turn completion, optional effects, two-player Swap endpoints, automatic scoring at the end of the final matching countdown, the same public failed-attempt reveal for wrong and late matches, no turn timeout.

## Engine phase map

| Phase | Legal gameplay |
| --- | --- |
| LOBBY | Room lobby: own Ready, host Start with 2–6 eligible connected ready participants. Between rounds: active-roster ready table |
| NEXT_ROUND_COUNTDOWN | Compatibility phase for a saved deal. Reconnecting seats resume directly into the deal. |
| INITIAL_PEEK | Each player privately reveals any two of their four cards once. Play opens after everyone’s second reveal and all flips have closed. |
| INTER_TURN | Matching and effects. The previous player may Call. An eligible player may Draw when the draw deadline passes. |
| HOLDING_DRAWN_CARD | Owner resolves draw; just-closed-window late matches receive one penalty per distinct attempted card |
| FINAL_MATCH_WINDOW | Allow three seconds for final matches after any required effects, then score automatically. |
| ROUND_RESULTS | Individual continuation to empty lobby; other players retain their result review |
| GAME_RESULTS | Each player advances from revealed hands to the round-four podium, then final standings, then the room lobby. |
| Paused (overlay) | Host Resume after reconnection, Abort; depleted-supply Redeal |

Lobby Home explicitly removes the authenticated membership and its reconnect credentials, freeing its capacity slot. The host transfers to the earliest remaining participant without resetting readiness. The last departure removes the empty room. Waiting late arrivals may leave without changing the active game; active players use the existing host Exit flow instead.
