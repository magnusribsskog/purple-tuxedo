// Purple Tuxedo's tunable defaults, in one place for every part that needs them.
//
// Loaded before content.js on Reddit, and by popup.html, so the panel knows the
// defaults without asking a Reddit tab, and can be set up from anywhere.
// content.js copies CONFIG before changing it.

(() => {
    // =========================================================================
    // CONFIGURATION
    // =========================================================================
    //
    // These are the values you actually want to tune. Change any value here
    // and reload the extension.

    const CONFIG = {

        // --- Scoring weights -------------------------------------------------
        // These four must add up to 1.0. They control how much each type of
        // badness contributes to the final slop score.
        WEIGHT_GRAMMAR:     0.6,   // Missing apostrophes, lowercase "i", etc.
        WEIGHT_SLANG:       0.3,   // "ur", "rn", "idk", "wanna", etc.
        WEIGHT_STYLE:       0.1,   // No sentence capitalisation, all-lowercase walls of text.
        WEIGHT_PUNCTUATION: 0.0,   // No terminal punctuation, excessive emoji density.

        // --- Nuke thresholds -------------------------------------------------
        // A comment must fail at least one of these to be considered for hiding.
        MIN_LENGTH:           200,  // Minimum character count to survive on length alone.
        SCORE_NUKE_THRESHOLD: 15,   // Slop score at or above this = low-effort regardless of length.
        ENABLE_NUKE_BY_SCORE: true, // Set false to only nuke by length, ignoring the score.

        // --- Hero detection --------------------------------------------------
        // A reply must clear both of these to rescue its lazy parent from being
        // hidden (turning a nuke into a shame badge + hero badge instead).
        CHILD_MIN_LENGTH: 200,  // Minimum characters in a reply to be considered a hero.
        CHILD_MIN_WORDS:   35,  // Minimum word count in a reply to be considered a hero.

        // --- Upvote immunity -------------------------------------------------
        // Comments at or above this upvote count are never hidden, however
        // weak. They can still wear the tuxedo if a hero replies.
        USE_UPVOTE_IMMUNITY: true,
        UPVOTE_THRESHOLD:    800,

        // --- Display ---------------------------------------------------------
        ENABLE_SCORE_DISPLAY: false, // Show a coloured "SLOP N" badge on every comment (useful for tuning).
        SHOW_PLACEHOLDERS:    false, // Replace hidden comments with a visible "[hidden]" marker.
        WEIGHT_EMOJI:         1.0,   // Reserved for future emoji scoring; not yet wired into computeScore().

        // --- Style penalties -------------------------------------------------
        // These feed into the style component of the slop score.
        ALL_LOWER_PENALTY:       2.0, // Points added per 100 words when entire comment is lowercase.
        ALL_LOWER_MIN_LEN:       150, // Only apply the all-lowercase penalty above this character count.
        EMOJI_DENSITY_THRESHOLD: 20,  // Emoji per 100 words above this triggers the emoji penalty.
        EMOJI_PENALTY:           3,   // Points added to punctuation score when emoji density is too high.

        // --- Grammar fixing --------------------------------------------------
        ENABLE_GRAMMAR_FIXES: true, // Rewrite visible text nodes in-place to fix apostrophes, caps, slang.

        // --- Visual badges ---------------------------------------------------
        SHAME_EMOJI: "🤵‍♂️",
        SHAME_LABEL: " ",
        HERO_EMOJI:  "⭐",
        HERO_LABEL:  " ",
    };

    const DEFAULT_SLOP_WEIGHTS = {
        // Missing apostrophes, lowercase "i"
        arent: ['grammar', 4], cant: ['grammar', 4], couldnt: ['grammar', 2],
        didnt: ['grammar', 5], dont: ['grammar', 6], havent: ['grammar', 2],
        hes: ['grammar', 5], isnt: ['grammar', 5], shes: ['grammar', 4],
        shouldnt: ['grammar', 2], theyre: ['grammar', 5], wont: ['grammar', 4],
        wouldnt: ['grammar', 2], youre: ['grammar', 6], i: ['grammar', 4],
        // Slang: scored, never rewritten
        cuz: ['slang', 4], idc: ['slang', 2], idk: ['slang', 1], ikr: ['slang', 4],
        imo: ['slang', 1], kinda: ['slang', 1], rn: ['slang', 6], tbh: ['slang', 1],
        ur: ['slang', 5], wanna: ['slang', 2],
    };

    const TUNABLE = [
        'MIN_LENGTH', 'SCORE_NUKE_THRESHOLD', 'ENABLE_NUKE_BY_SCORE',
        'CHILD_MIN_LENGTH', 'CHILD_MIN_WORDS', 'USE_UPVOTE_IMMUNITY',
        'UPVOTE_THRESHOLD', 'ENABLE_GRAMMAR_FIXES', 'ENABLE_SCORE_DISPLAY',
        'SHOW_PLACEHOLDERS', 'WEIGHT_GRAMMAR', 'WEIGHT_SLANG', 'WEIGHT_STYLE',
    ];

    globalThis.TuxDefaults = Object.freeze({ CONFIG, DEFAULT_SLOP_WEIGHTS, TUNABLE });
})();
