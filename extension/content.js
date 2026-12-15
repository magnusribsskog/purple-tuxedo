/*
 * Purple Tuxedo of Shame
 * ======================
 * Hides low-effort Reddit comments and highlights substantive replies.
 *
 * A comment is judged on two axes:
 *   - Length: must meet MIN_LENGTH characters.
 *   - Slop score: a weighted tally of grammar errors, slang, style issues,
 *     and punctuation problems. Higher = worse. If the score exceeds
 *     SCORE_NUKE_THRESHOLD, the comment is considered low-effort regardless
 *     of length.
 *
 * When a low-effort top-level comment has a substantive reply (a "hero"),
 * the parent gets a shame badge instead of being hidden, and the reply
 * gets a hero badge. This rewards people who bother to correct or expand
 * on lazy comments.
 *
 * Comments above UPVOTE_THRESHOLD upvotes are never hidden, on the
 * assumption that community approval outweighs style concerns. They can
 * still wear the shame badge if a hero replies: a hero saves the thread.
 *
 * The grammar fix feature rewrites visible text in place to correct missing
 * apostrophes and capitalisation. Slang is never rewritten. It is purely
 * cosmetic and does not touch voting or Reddit's data.
 *
 * Text correction is handled by grammar-fixer.js (GrammarFixer, PlaceholderProtector).
 * Slop scoring lives here.
 *
 * v1.3.8 — comments by authors with a flair are found again. Reddit draws
 *          the flair with the same markup as the comment, just before it:
 *          an emoji flair left the comment unfixed and unreportable, and a
 *          text flair was fixed and scored in the comment's place.
 * v1.3.7 — the slop score reads the author's own words again: grammar fixes
 *          ran first and the score read the fixed text, so it barely saw
 *          grammar at all. A hero reply that loads late still saves the
 *          comment above it, and a comment Reddit later replaces with new
 *          words is judged again. The parade gives back a page's own styles.
 *          On other sites, nothing inside an editable region is ever written,
 *          pausing cancels work already in flight, and the page-world hook is
 *          installed only while "Fix grammar on other sites" is on. A short
 *          English comment on an English page is fixed ("i love this").
 *          Alt-click a comment's paragraph during the parade to report it.
 *          Deleted and removed comments are no longer scored, shamed or
 *          counted as heroes: their placeholder text is nobody's words.
 * v1.3.6 — a comment frame that grows while its tab is in the background
 *          now starts too (a slow poll backs up the resize event).
 * v1.3.5 — comment sections inside iframes (Disqus and friends) are reached:
 *          the cross-site scripts run in every frame big enough for prose,
 *          so ad slots stay untouched; one parade judge per tab.
 * v1.3.4 — the grammar engine takes language packs. English is the first
 *          and only one; text in a language without a pack is left alone.
 * v1.3.3 — the parade follows you through a site: a fresh page load
 *          resumes it until its ten minutes are up, you turn it off, or
 *          you leave the site.
 * v1.3.2 — other sites ask Chrome's built-in language detector first. A
 *          paragraph it is sure is not English is left alone (French "dont"
 *          survives); on a clearly non-English page, short comments are left
 *          alone too. Short text is too short to judge, so there the old
 *          guards still decide.
 * v1.3.1 — "cant" becomes "can't", but only when a verb follows it or it
 *          opens a question. Religious cant, railway cant and "they cant
 *          the track" are left alone.
 * v1.3.0 — bug reports from the parade. Off Reddit, with the fixer on, click
 *          a stamp for a card (before, after, each rule, where it sits),
 *          judge it and describe it in your own words; alt-click a paragraph
 *          for a fix it missed. Findings collect across pages, and the panel
 *          saves them as one .org report in Downloads/tux-bugs, ready to
 *          attach to an issue or hand to an AI assistant. Stamps now float
 *          above the page, so no site's layers can cover or erase them.
 * v1.2.3 — Steam-style review cards (whole card clickable) get fixed, and a
 *          short label such as a reviewer's name keeps its first word.
 * v1.2.2 — an initialism no longer ends a sentence: "the U.S. would" and
 *          "D.C. home" stay as written (also a.m., Ph.D.).
 * v1.2.1 — handles and identifiers keep their case at a sentence start:
 *          "gueris24" no longer becomes "Gueris24", nor do gueris_tv, v2 or
 *          iPhone change.
 * v1.2.0 — fixing grammar on other sites is now experimental and off by
 *          default. Away from Reddit it did odd things on sites that rebuild
 *          their pages their own way, and an extension that quietly edits
 *          every page you visit should be invited in. Until switched on in
 *          the panel, it does nothing off Reddit. Reddit is unchanged.
 *          With it on, "Parade the fixes" in the panel stamps every
 *          paragraph it changed; hover a stamp for each rule, before → after.
 * v1.1.2 — replies get fixed too. Tux used to accept a whole thread from
 *          Reddit, admire the top comment, and ignore everyone who answered
 *          it. Comments are now fixed when they arrive, not once you are
 *          already reading them, and text Reddit quietly puts back is fixed
 *          again.
 * v1.1.1 — the slop score judges only what the author wrote, not what they
 *          quoted.
 * v1.1.0 — the Brainrot Parade: a diagnostic mode, toggled from the panel,
 *          that hides nothing and stamps every verdict instead.
 * v1.0.0 — first public release.
 */

(function () {
    'use strict';

    // =========================================================================
    // CONFIGURATION
    // =========================================================================
    //
    // The values you actually want to tune are in defaults.js, shared with the
    // panel. Everything below is machinery. This is a copy, because loadSettings
    // and the storage listener change CONFIG.
    const CONFIG = { ...globalThis.TuxDefaults.CONFIG };


    // =========================================================================
    // UTILITIES
    // =========================================================================

    function getElementText(el) {
        return el?.innerText || el?.textContent || '';
    }

    // What the author wrote, without what they quoted. The score judges the
    // debater, so the opponent's words in a blockquote (and code, which isn't
    // prose) don't count against them. The fixer already leaves those alone
    // (FIX_SKIP_BLOCK). Each outermost quote's own innerText is cut from the
    // element's innerText in document order, so line breaks survive. A comment
    // that is nothing but a quote keeps its full text: there is nothing of the
    // author's to judge, and an empty result would read as "Collapsed".
    const NOT_THE_AUTHORS = 'blockquote, pre, code';
    function authorText(el) {
        const full = getElementText(el);
        const quoted = [...(el?.querySelectorAll?.(NOT_THE_AUTHORS) || [])]
            .filter(q => {                     // outermost only: a quote inside a quote is cut with it
                const outer = q.parentElement?.closest(NOT_THE_AUTHORS);
                return !outer || !el.contains(outer);
            });
        if (!quoted.length) return full;
        let own = '', from = 0;
        for (const q of quoted) {
            const t = getElementText(q).trim();
            if (!t) continue;
            const at = full.indexOf(t, from);
            if (at < 0) continue;              // not found in order: keep the text rather than guess
            own += full.slice(from, at);
            from = at + t.length;
        }
        own += full.slice(from);
        return own.trim() ? own : full;
    }


    // =========================================================================
    // COMMENT TEXT EXTRACTION
    // =========================================================================
    //
    // Reddit's "Shreddit" rewrite (2023-) uses Web Components, which means the
    // comment text is often hidden inside a Shadow DOM — a separate, encapsulated
    // DOM tree attached to a custom element. Normal querySelector() calls cannot
    // see inside shadow roots, so we need to check there explicitly first.
    //
    // The function tries three strategies in order, returning as soon as it finds
    // a non-empty result from a known element. Strategy 3 is only reached when
    // no known element can be found at all.
    //
    //   1. Shadow DOM: access comment.shadowRoot and look for known elements inside it.
    //   2. Light DOM: look for the same elements as direct children of the comment
    //      element, which is how older Reddit markup works.
    //   3. Nuclear fallback: manually walk every text node in the entire comment
    //      element and concatenate them, skipping nodes inside code blocks, links,
    //      and blockquotes to avoid picking up noise.

    function extractCommentText(comment) {
        if (!comment) return '';

        // --- Strategies 1 and 2: the body, shadow DOM then light DOM ---
        for (const el of bodyCandidates(comment)) {
            const txt = authorText(el).trim();
            if (txt.length > 0) return txt;
        }

        // --- Strategy 3: Text node walker ---
        const uiChromePattern = /^(reply|share|more replies|save|report|follow|•|\d+)$/i;

        let text = '';
        const walker = document.createTreeWalker(comment, NodeFilter.SHOW_TEXT, null);
        while (walker.nextNode()) {
            const node   = walker.currentNode;
            const parent = node.parentElement;

            if (parent && parent.closest('shreddit-comment') !== comment) continue;
            if (parent && parent.closest('blockquote, pre, code, a[href^="http"], [class*="code"]')) continue;
            if (parent && parent.closest(FLAIR)) continue;

            const val = node.textContent.trim();
            if (!val || uiChromePattern.test(val)) continue;

            text += val + ' ';
        }
        return text.trim();
    }

    // =========================================================================
    // PARAGRAPH-LEVEL FIXING
    // =========================================================================
    //
    // The fixer reads a whole paragraph, not one text node: a browser splits a
    // paragraph into several nodes around links and emphasis. These helpers
    // find a comment's own text and group its nodes into paragraphs. The same
    // approach as the bundled grammar fixer (everywhere/content.js).

    const BODY_SELECTORS = [
        'shreddit-text', '.RichTextJSON-root', 'faceplate-formatted-text',
        '[slot="text"]', 'div[data-slot="comment"]', 'div[id$="-post-rtjson-content"]',
        'div.text-14', '.comment-body',
    ];
    // Where a comment's body may be, best first: its own rtjson body by exact
    // id, then every match of every body selector, never just the first. A
    // user's flair is rendered with the same markup (an id of plain
    // "-post-rtjson-content") and comes before the body: taking the first
    // match found an empty emoji flair, gave up, and left a comment unfixed,
    // unreportable and scored on page chrome. A
    // flair with text would have been fixed and scored instead of the comment.
    const FLAIR = '.flair-content, author-flair-event-handler, [aria-label^="Flair"]';
    function* bodyCandidates(comment) {
        const id = comment.getAttribute('thingid');
        const roots = comment.shadowRoot ? [comment.shadowRoot, comment] : [comment];
        const seen = new Set();
        for (const root of roots) {
            const sels = id ? [`[id="${CSS.escape(id)}-post-rtjson-content"]`, ...BODY_SELECTORS] : BODY_SELECTORS;
            for (const sel of sels) {
                for (const el of root.querySelectorAll(sel)) {
                    if (seen.has(el)) continue;
                    seen.add(el);
                    if (el.closest(FLAIR)) continue;
                    if (root === comment && el.closest('shreddit-comment') !== comment) continue;
                    yield el;
                }
            }
        }
    }
    // Read for context, never written.
    const FIX_FROZEN = 'a, code, kbd, samp, img, faceplate-number, [contenteditable], textarea, input';
    // Not prose at all: quoted text belongs to someone else, code is code.
    const FIX_SKIP_BLOCK = 'pre, blockquote, textarea, [contenteditable], button, label, script, style';
    const INLINE_TAGS = new Set([
        'A', 'ABBR', 'B', 'BDI', 'BDO', 'CITE', 'CODE', 'DATA', 'DFN', 'EM',
        'FONT', 'I', 'INS', 'DEL', 'KBD', 'MARK', 'Q', 'S', 'SAMP', 'SMALL',
        'SPAN', 'STRONG', 'SUB', 'SUP', 'TIME', 'U', 'VAR', 'WBR', 'SLOT',
    ]);

    // The comment's own text element, or null. Only an element that belongs to
    // this comment (not a nested reply) and actually holds text. With no such
    // element the comment is left unfixed rather than walking Reddit's buttons.
    // Media: a picture, GIF or video in the comment's own content. A comment
    // with media is never judged on its length, because the picture is the
    // point; its words still count towards the slop score. Emotes are not
    // media: they are words drawn as pictures.
    //
    // An empty comment is judged only on evidence that it really has nothing
    // to read: pictures (emotes too) in its own content, no words anywhere
    // beside them, and nothing Tux cannot see into. Text skipped elsewhere
    // (a quote, a link) counts as words here. Otherwise it is unread, and left
    // alone. If in doubt, the answer is "unread".
    const MEDIA = 'img, video, shreddit-player';
    function shadowOf(el) {
        // Chrome lets an extension see closed shadow roots too. Where it can't
        // be asked, an unopened custom element is something we cannot see into.
        const ask = typeof chrome !== 'undefined' && chrome.dom?.openOrClosedShadowRoot;
        if (ask) return ask(el) || null;
        return el.shadowRoot || (el.localName.includes('-') ? undefined : null);
    }
    // Reddit marks its emotes in the alt text (":kekw:") or serves them from its
    // emoji host; failing both, a loaded image drawn at emote size is one. Only
    // a loaded image's drawn size is evidence: width and height attributes can
    // be overridden by CSS, and an image still loading (or broken) is drawn as a
    // placeholder whose size says nothing. Until it loads it counts as media,
    // and its load is a reason to look again (watchMedia).
    const EMOTE_MAX = 40;
    function isEmote(img) {
        if (img.localName !== 'img') return false;
        if (/^:[^:\s]+:$/.test(img.getAttribute('alt') || '')) return true;
        try { if (/(^|\.)emoji\.redditmedia\.com$/.test(new URL(img.src, document.baseURI).hostname)) return true; } catch {}
        if (!img.complete || !img.naturalWidth) return false;
        // A hidden comment draws nothing, and its pictures measure zero. That
        // is no evidence either way: keep what the picture last measured as,
        // or hiding a comment would change its verdict and show it again. The
        // answer belongs to the picture shown, not the element: a new source
        // has not been measured.
        const src = img.currentSrc || img.src;
        const box = img.getBoundingClientRect();
        if (!box.width || !box.height) {
            const was = emoteSize.get(img);
            return was?.src === src ? was.emote : false;
        }
        const emote = box.width <= EMOTE_MAX && box.height <= EMOTE_MAX;
        emoteSize.set(img, { src, emote });
        return emote;
    }
    const emoteSize = new WeakMap();
    function lookAt(comment) {
        const body = [...bodyCandidates(comment)][0];
        if (!body) return { media: false, wordless: false };
        const box = body.closest('[slot="comment"]') || body.parentElement || body;
        let media = false, pictures = false, words = false, opaque = false;
        // An element is read through its shadow root and its children alike;
        // a player is media, and is still looked inside.
        const visit = el => {
            const shadow = shadowOf(el);
            if (shadow === undefined) opaque = true;
            else if (shadow) walk(shadow);
            walk(el);
        };
        const walk = root => {
            for (const n of root.childNodes) {
                if (n.nodeType === Node.TEXT_NODE) { if (n.nodeValue.trim()) words = true; continue; }
                if (n.nodeType !== Node.ELEMENT_NODE) continue;
                if (n.matches('script, style, template, svg, shreddit-comment') || n.matches(FLAIR)) continue;
                if (n.matches(MEDIA)) { pictures = true; if (!isEmote(n)) media = true; }
                visit(n);
            }
        };
        visit(box);
        return { media, wordless: pictures && !words && !opaque };
    }

    // What a judged comment's media looked like when it was judged. Media can
    // change afterwards without its words changing: a picture added or taken
    // away, an image that loads and turns out to be emote-sized. When the
    // answer changes, the thread is judged again (one re-judgment per burst).
    const judgedMedia = new WeakMap();
    const mediaKey = seen => `${seen.media}/${seen.wordless}`;
    let mediaRejudge = 0;
    function mediaChanged(comment) {
        if (!comment?.hasAttribute('data-processed') || !judgedMedia.has(comment)) return;
        if (comment.parentElement?.closest('shreddit-comment')) return;   // a reply's media is its own
        if (mediaKey(lookAt(comment)) === judgedMedia.get(comment) || mediaRejudge) return;
        mediaRejudge = setTimeout(() => { mediaRejudge = 0; reevaluate(); }, 50);
    }
    // Tux's own additions to a page: badges, placeholders, parade stamps and
    // cards. Adding or removing them changes nothing about a comment's media.
    const OURS = '.grammar-score, .shame-badge, .hero-badge, .nuker-placeholder, [data-grammar-fixer-ui]';
    const onlyOurs = m => m.type === 'childList' &&
        [...m.addedNodes, ...m.removedNodes].every(n => n.nodeType === Node.ELEMENT_NODE && n.matches(OURS));
    // The comment that owns a node, across shadow boundaries.
    function ownerComment(node) {
        while (node) {
            const c = node.closest?.('shreddit-comment');
            if (c) return c;
            const root = node.getRootNode?.();
            node = root instanceof ShadowRoot ? root.host : null;
        }
        return null;
    }

    function commentBody(comment) {
        for (const el of bodyCandidates(comment)) {
            if (getElementText(el).trim()) return el;
        }
        return null;
    }


    // Reddit's custom elements are often laid out inline inside a sentence.
    function isInline(el) {
        if (INLINE_TAGS.has(el.tagName)) return true;
        if (!el.tagName.includes('-')) return false;
        return /^(inline|contents)/.test(getComputedStyle(el).display);
    }

    // The nearest non-inline ancestor of a text node, never above the body.
    function blockOf(node, limit) {
        let el = node.parentElement;
        while (el && el !== limit && isInline(el)) el = el.parentElement;
        return el || limit;
    }

    // A paragraph's text pieces in order. A line break or a nested block ends
    // the sentence run; nested blocks are fixed as paragraphs of their own.
    function collectSegments(block) {
        const segments = [];
        const walk = parent => {
            for (const child of parent.childNodes) {
                if (child.nodeType === Node.TEXT_NODE) {
                    if (!child.nodeValue) continue;
                    const frozen = !!child.parentElement?.closest(FIX_FROZEN);
                    segments.push({ node: child, text: child.nodeValue, frozen });
                } else if (child.nodeType === Node.ELEMENT_NODE) {
                    if (child.tagName === 'BR' || !isInline(child)) {
                        segments.push({ node: null, text: '\n', frozen: true });
                    } else {
                        walk(child);
                    }
                }
            }
        };
        walk(block);
        return segments;
    }


    // =========================================================================
    // GRAMMAR SERVICE
    // =========================================================================
    //
    // Responsible for two things:
    //   1. Deciding whether a comment is English (skip scoring on other languages).
    //   2. Analysing text and returning a slop score.
    //
    // Text correction (fixing "dont" → "don't", etc.) is handled by GrammarFixer
    // in grammar-fixer.js. GrammarService.analyze() uses GrammarFixer.dictionary
    // and GrammarFixer's compiled regexes as its source of truth for what counts
    // as a grammar or slang error.

    // What counts as slop is Tux's judgement, not the fixer's. The fixer
    // (grammar-fixer.js) only repairs grammar and never rewrites slang,
    // because "idk" and "rn" carry tone. Slang still counts against the score.
    const DEFAULT_SLOP_WEIGHTS = globalThis.TuxDefaults.DEFAULT_SLOP_WEIGHTS;   // defaults.js; setSlopWeights copies it
    // Case-insensitive ("Dont" at a sentence start is still missing its
    // apostrophe), except that a correct capital "I" is not an error: counting
    // it would punish careful first-person writing.
    // Editable from the panel (tuxSettings.slopWeights); words are escaped,
    // so a stray symbol in one cannot break the pattern.
    let SLOP_WEIGHTS, SLOP_REGEX;
    function setSlopWeights(table) {
        SLOP_WEIGHTS = {};
        for (const [w, v] of Object.entries(table || {})) {
            const word = String(w).toLowerCase().trim();
            if (!word || !Array.isArray(v) || !['grammar', 'slang'].includes(v[0]) || !(Number(v[1]) >= 0)) continue;
            SLOP_WEIGHTS[word] = [v[0], Number(v[1])];
        }
        const keys = Object.keys(SLOP_WEIGHTS).map(k => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
        SLOP_REGEX = keys.length ? new RegExp(`\\b(${keys.join('|')})\\b`, 'gi') : /(?!)/g;
    }
    setSlopWeights(DEFAULT_SLOP_WEIGHTS);

    // Common in English, rare in Norwegian and German.
    const COMMON_ENGLISH = /\b(the|and|that|this|with|from|you|are|have|for|not|but|is|it|of|to|a|my|was|they|what|just|like|would|people|because)\b/gi;

    const GrammarService = {

        // Is this comment English? Judged per comment, never once per thread:
        // a single unlucky comment would otherwise switch scoring off for all.
        // Short comments carry too little evidence and count as English.
        detectLanguage(text) {
            if (text.length <= 150) return true;
            const { text: shielded } = PlaceholderProtector.replaceProtected(text);
            const hits = shielded.match(COMMON_ENGLISH) || [];
            return new Set(hits.map(m => m.toLowerCase())).size >= 3;
        },

        analyze(rawText) {
            const clean     = rawText.replace(/\s+/g, ' ').trim();
            const words     = clean.split(/\s+/).filter(w => w.length > 0);
            const wordCount = words.length || 1;

            if (clean.length < 50 || !this.detectLanguage(clean)) {
                return { grammarPoints: 0, slangPoints: 0, stylePoints: 0, punctuationPoints: 0, wordCount };
            }

            const { text: protectedText } = PlaceholderProtector.replaceProtected(clean);

            let grammarPoints = 0, slangPoints = 0, stylePoints = 0, punctuationPoints = 0;

            let match;
            SLOP_REGEX.lastIndex = 0;
            while ((match = SLOP_REGEX.exec(protectedText)) !== null) {
                if (match[1] === 'I') continue;
                const entry = SLOP_WEIGHTS[match[1].toLowerCase()];
                if (!entry) continue;
                const [category, points] = entry;
                if (category === 'grammar') grammarPoints += points;
                else slangPoints += points;
            }

            GrammarFixer.sentenceStartRegex.lastIndex = 0;
            while ((match = GrammarFixer.sentenceStartRegex.exec(protectedText)) !== null) {
                const before  = protectedText.substring(0, match.index);
                let prevWord  = before.split(/\s+/).pop()?.replace(/[.,!?;:"'()[\]]+$/, '').toLowerCase() || '';
                if (!GrammarFixer.abbreviations.has(prevWord)) {
                    stylePoints += 4;
                }
            }

            if (clean === clean.toLowerCase() && clean.length > CONFIG.ALL_LOWER_MIN_LEN) {
                stylePoints += CONFIG.ALL_LOWER_PENALTY * (wordCount / 100);
            }

            if (!/[.!?]$/.test(clean)) {
                punctuationPoints += 8;
            }

            const emojiCount   = (clean.match(/\p{Emoji_Presentation}/gu) || []).length;
            const emojiDensity = (emojiCount / wordCount) * 100;
            if (emojiDensity > CONFIG.EMOJI_DENSITY_THRESHOLD) {
                punctuationPoints += CONFIG.EMOJI_PENALTY;
            }

            return { grammarPoints, slangPoints, stylePoints, punctuationPoints, wordCount };
        },

        computeScore(analysis) {
            const { grammarPoints, slangPoints, stylePoints, punctuationPoints, wordCount } = analysis;

            const grammarDensity     = (grammarPoints     / wordCount) * 100;
            const slangDensity       = (slangPoints       / wordCount) * 100;
            const styleDensity       = (stylePoints       / wordCount) * 100;
            const punctuationDensity = (punctuationPoints / wordCount) * 100 * 0.5;

            return grammarDensity     * CONFIG.WEIGHT_GRAMMAR     +
                   slangDensity       * CONFIG.WEIGHT_SLANG       +
                   styleDensity       * CONFIG.WEIGHT_STYLE       +
                   punctuationDensity * CONFIG.WEIGHT_PUNCTUATION;
        },

        attachScoreBadge(comment, score) {
            if (!CONFIG.ENABLE_SCORE_DISPLAY) return;
            if (comment.querySelector('.grammar-score')) return;

            const hue   = Math.max(0, Math.min(120 - score * 6, 120));
            const color = `hsl(${hue}, 90%, 45%)`;
            const badge = document.createElement('span');
            badge.className   = 'grammar-score';
            badge.textContent = `SLOP ${Math.round(score)}`;
            badge.style.cssText = `
                display: inline-block !important; background: ${color} !important;
                color: white !important; font-size: 10px !important; font-weight: 900 !important;
                padding: 1px 6px !important; border-radius: 4px !important;
                margin-right: 8px !important; vertical-align: middle !important;
                font-family: sans-serif !important;
            `;

            const header = comment.querySelector('div[id^="comment-header"], shreddit-comment > div:first-child') || comment;
            header.insertAdjacentElement('afterbegin', badge);
        }
    };


    // =========================================================================
    // NUKER ENGINE
    // =========================================================================

    // =========================================================================
    // SETTINGS AND DIAGNOSTICS
    // =========================================================================
    //
    // The toolbar panel (popup.html) edits these keys in chrome.storage.local;
    // everything else in CONFIG stays code-only. Without chrome.storage,
    // CONFIG's defaults simply apply.

    const TUNABLE = globalThis.TuxDefaults.TUNABLE;   // defaults.js
    const DEFAULTS = Object.fromEntries(TUNABLE.map(k => [k, CONFIG[k]]));
    const hasStorage = typeof chrome !== 'undefined' && !!chrome.storage?.local;

    function loadSettings() {
        if (!hasStorage) return Promise.resolve();
        return chrome.storage.local.get('tuxSettings').then(({ tuxSettings }) => {
            for (const k of TUNABLE) if (tuxSettings && k in tuxSettings) CONFIG[k] = tuxSettings[k];
            if (tuxSettings?.slopWeights) setSlopWeights(tuxSettings.slopWeights);
        }).catch(() => {});
    }

    // What happened on this page, for the panel. The lookup failures are the
    // early warning: each counts a comment Tux could not read and so left
    // alone. A rising number means Reddit changed shape again.
    function freshStats() {
        return {
            judged: 0, hidden: { Short: 0, Slop: 0, Collapsed: 0 },
            tuxedos: 0, heroes: 0, sparedByUpvotes: 0, paragraphsFixed: 0,
            failures: { noBody: 0, noScore: 0, noThingId: 0, noText: 0, thrown: 0 },
        };
    }
    let STATS = freshStats();
    // From the manifest, so a release cannot forget to bump it here. A
    // userscript has no manifest.
    const VERSION = (typeof chrome !== 'undefined' && chrome.runtime?.getManifest?.().version) || 'userscript';

    // The author's words as first seen. A re-evaluation after a settings
    // change must judge these, not the text the fixer has since cleaned up.
    const rawTextOf = new WeakMap();

    // A deleted or removed comment has no author's words left. Its body slot
    // is gone, so extraction falls through to the text-node walker and scores
    // Reddit's own chrome and placeholder (a removed comment scored SLOP 23 and
    // was "saved" by a hero). Such a comment is not judged,
    // badged, hidden or counted as a hero. Its replies are judged as usual.
    function isGone(comment) {
        const author = (comment.getAttribute('author') || '').trim().toLowerCase();
        return author === '[deleted]' || author === '[removed]'
            || comment.hasAttribute('is-comment-deleted')
            || comment.hasAttribute('deleted') || comment.hasAttribute('removed');
    }
    // Called before every grammar write, not only in processComment: fixing
    // is eager (start(), handleMutations, Refix) and judging is lazy, so a
    // capture in processComment read text the fixer had already changed and
    // undercounted the very mistakes the slop score counts. An empty read is
    // not cached: a hydrating comment is caught on its first non-empty pass.
    function captureRaw(comment) {
        if (rawTextOf.has(comment)) return;
        const txt = extractCommentText(comment);
        if (txt.trim()) rawTextOf.set(comment, txt);
    }

    // Reddit can replace a body after Tux has read and judged it, with
    // different words (partial hydration). A put-back of the server text, or a
    // body half fixed and half restored, fixes to the same text as the words
    // first seen: that is the same revision, and the raw text stands. Anything
    // else is a new revision: its words become the raw text, and a judged
    // top-level comment must be judged again.
    function revised(comment) {
        const was = rawTextOf.get(comment);
        if (!was) return false;
        const now = extractCommentText(comment);
        if (!now.trim() || now === was) return false;
        const same = t => GrammarFixer.fix(t.replace(/\s+/g, ' ').trim());
        if (same(now) === same(was)) return false;
        rawTextOf.set(comment, now);
        return comment.hasAttribute('data-processed') && !comment.parentElement?.closest('shreddit-comment');
    }

    // Top-level comments judged weak with no hero yet, and what was done to
    // them. A reply that arrives or hydrates later can still save them
    // (finding 3).
    let unrescued = new WeakMap();

    // What the fixer did to each paragraph, for the report card: the words
    // before the first fix, the words now, and the corrections that got them
    // there. Only fixed paragraphs are kept; any other is a possible miss.
    const fixedBlocks = new WeakMap();

    // =========================================================================
    // REFIX: TEXT THAT CHANGES AFTER IT WAS FIXED
    // =========================================================================
    //
    // A processed mark records an encounter, not completion. Reddit hydrates: a comment can be fixed and
    // then have its server text put back, or its body replaced, after Tux has
    // read it. The comment observer below only hears new shreddit-comments, so
    // those rewrites went unfixed (intermittent: a reply
    // left with "i dont" and "im"). This watches text inside comments already
    // processed, light DOM and open shadow roots, and fixes them again at once:
    // the observer already batches, and a frame callback would never run in a
    // background tab. Our own writes come back in a later batch and are
    // skipped; the fixer is idempotent, so a pass over fixed text writes nothing.
    const Refix = {
        produced: new WeakMap(),               // text node -> the value we wrote
        known: new WeakSet(),                  // comments the fixer has met
        roots: new WeakSet(),
        observer: null,

        watch(root) {
            if (!root || this.roots.has(root)) return;
            this.roots.add(root);
            this.observer ||= new MutationObserver(m => this.heard(m));
            this.observer.observe(root, { childList: true, subtree: true, characterData: true });
        },

        heard(mutations) {
            const pending = new Set(), touched = new Set();
            for (const m of mutations) {
                if (!onlyOurs(m)) touched.add(ownerComment(m.target.nodeType === Node.ELEMENT_NODE ? m.target : m.target.parentElement));
                if (m.type === 'characterData' && this.produced.get(m.target) === m.target.nodeValue) continue;
                const node = m.target.nodeType === Node.ELEMENT_NODE ? m.target : m.target.parentElement;
                if (!node) continue;
                const root = node.getRootNode();
                const comment = node.closest('shreddit-comment') ||
                    (root instanceof ShadowRoot ? root.host.closest('shreddit-comment') : null);
                if (!comment || !this.known.has(comment)) continue;
                const body = commentBody(comment);       // the body, or what replaced it
                if (body && (body.contains(node) || node.contains(body))) pending.add(comment);
            }
            // Read before the fixer writes: a new revision is judged on its own
            // words. One re-judgment covers every revision in the batch.
            let rejudge = false;
            for (const c of pending) if (guarded('revise', c, () => revised(c))) rejudge = true;
            for (const c of pending) {
                guarded('refix', c, () => NukerEngine.applyFixesToTextNodes(c));
                guarded('hero', c, () => NukerEngine.heroArrived(c));   // its text may only now be long enough
            }
            if (rejudge) reevaluate();
            else for (const c of touched) if (c) guarded('media', c, () => mediaChanged(c));
        },
    };

    // One comment's failure must never cost its neighbours. Every per-comment
    // step runs through here: an exception is counted and logged with the
    // comment's id, and the loop goes on. Before this, a throw inside a
    // mutation batch silently dropped every comment after it in that batch:
    // never fixed, never judged. Errors are shown in the panel, not swallowed.
    function guarded(step, comment, fn) {
        try { return fn(); }
        catch (e) {
            STATS.failures.thrown++;
            console.warn(`Purple Tuxedo: ${step} failed on ${comment?.getAttribute?.('thingid') || 'a comment'}`, e);
        }
    }

    // A comment with no text yet is usually still hydrating. Wait a little for
    // it before judging it "Collapsed"; one Reddit marks collapsed is judged at
    // once, as before.
    const TEXT_WAIT_MS = 250, TEXT_WAIT_TRIES = 8;
    const textWaits = new WeakMap();

    // The Brainrot Parade (parade.js) is optional: without it, Tux runs as
    // ever. Its stamps name the verdict in a few loud words.
    const paradeOn = () => typeof Parade !== 'undefined' && Parade.active;
    function stampText(reason) {
        const [kind, detail = ''] = reason.split(' ');
        if (kind === 'Slop')  return `SLOP ${Math.round(parseFloat(detail.slice(1)))}`;
        if (kind === 'Short') return `TOO SHORT · ${parseInt(detail.slice(1), 10)}`;
        return 'COLLAPSED';
    }

    const NukerEngine = {

        hideComment(comment, reason = '') {
            STATS.hidden[reason.split(' ')[0]] = (STATS.hidden[reason.split(' ')[0]] || 0) + 1;
            console.log(`[Nuker] Hiding: ${reason}`.trim());
            comment.classList.add('nuked-comment');
            if (CONFIG.SHOW_PLACEHOLDERS) {
                const ph = document.createElement('div');
                ph.className   = 'nuker-placeholder';
                ph.textContent = '[Comment hidden by Purple Tuxedo]';
                comment.parentNode?.insertBefore(ph, comment);
            }
        },

        getCommentScore(comment) {
            if (!CONFIG.USE_UPVOTE_IMMUNITY) return null;

            // The comment states its own score. Searching for a number inside
            // it finds the reply or award count on current Reddit; the
            // selectors below are only a fallback for older markup.
            const own = parseInt(comment.getAttribute('score'), 10);
            if (!isNaN(own)) return own;

            const selectors = [
                'faceplate-number[number]',
                '[data-testid="comment-score"]',
                '.score',
                'faceplate-number',
                '[aria-label*="upvotes"]',
                '[aria-label*="points"]',
            ];

            for (const sel of selectors) {
                const el = comment.querySelector(sel);
                if (!el) continue;

                let val = (
                    el.getAttribute('number') ||
                    el.textContent             ||
                    el.getAttribute('aria-label') ||
                    ''
                ).replace(/[^0-9kKmM.-]/g, '').trim().toLowerCase();

                if      (val.endsWith('k')) val = parseFloat(val) * 1000;
                else if (val.endsWith('m')) val = parseFloat(val) * 1000000;

                const num = parseInt(val, 10);
                if (!isNaN(num)) return num;
            }
            STATS.failures.noScore++;   // after every fallback, not the first (finding 7)
            return null;
        },

        hasUpvoteImmunity(comment) {
            const score = this.getCommentScore(comment);
            return score !== null && score >= CONFIG.UPVOTE_THRESHOLD;
        },

        applyShameBadge(comment) {
            if (comment.querySelector('.shame-badge')) return;
            STATS.tuxedos++;
            const badge = document.createElement('span');
            badge.className = 'shame-badge';
            badge.innerHTML = `${CONFIG.SHAME_EMOJI} ${CONFIG.SHAME_LABEL}`;
            badge.style.cssText = `
                display: inline-block !important; background: #9b4d96 !important; color: white !important;
                font-size: 0.7em !important; font-weight: bold !important; padding: 2px 8px !important;
                border-radius: 12px !important; margin-right: 8px !important; margin-bottom: 4px !important;
                letter-spacing: 0.5px !important; text-transform: uppercase !important;
                border: 1px solid rgba(255,255,255,0.3) !important; box-shadow: 0 1px 3px rgba(0,0,0,0.3) !important;
            `;
            comment.insertBefore(badge, comment.firstChild);
        },

        applyHeroBadge(comment) {
            if (comment.querySelector('.hero-badge')) return;
            STATS.heroes++;
            const badge = document.createElement('span');
            badge.className = 'hero-badge';
            badge.innerHTML = `${CONFIG.HERO_EMOJI}${CONFIG.HERO_LABEL}`;
            badge.style.cssText = `
                display: inline-block !important; background: #b8860b !important; color: white !important;
                font-size: 0.7em !important; font-weight: bold !important; padding: 2px 8px !important;
                border-radius: 12px !important; margin-right: 8px !important; margin-bottom: 4px !important;
                letter-spacing: 0.5px !important; text-transform: uppercase !important;
                border: 1px solid rgba(255,255,255,0.3) !important; box-shadow: 0 1px 3px rgba(0,0,0,0.3) !important;
            `;
            comment.insertBefore(badge, comment.firstChild);
            comment.classList.add('hero-reply');
        },

        isStrongReply(replyElement) {
            if (isGone(replyElement)) return false;
            const text  = extractCommentText(replyElement).replace(/\s+/g, ' ').trim();
            const words = text.split(/\s+/).filter(w => w.length > 0);

            if (text.length < CONFIG.CHILD_MIN_LENGTH) return false;
            if (words.length < CONFIG.CHILD_MIN_WORDS)  return false;

            if (text === text.toUpperCase() && text.length > 10) return false;

            const nonText = (text.match(/[^\p{L}\p{N}\s]/gu) || []).length;
            if (text.length > 0 && (nonText / text.length) > 0.6) return false;

            const sentenceCount = (text.match(/[.!?]/g) || []).length;
            if (text.length > 200 && sentenceCount < 2) return false;

            return true;
        },

        // Replies by what they are, not where they sit: each reply names its
        // parent in parentid. Reddit nests replies several elements deep
        // (<details> > div > div), so position is not a reliable signal.
        getDirectChildren(comment) {
            const id = comment.getAttribute('thingid');
            if (!id) { STATS.failures.noThingId++; return []; }
            return Array.from(comment.querySelectorAll(`shreddit-comment[parentid="${CSS.escape(id)}"]`));
        },

        // Fixes a comment's own text a paragraph at a time. Fixed one text node
        // at a time, the word after a link would look like a sentence start
        // ("her" -> "Her") and short pieces would be too small to judge. The
        // paragraph is read as one text and every change goes back into the
        // node it came from (GrammarFixer.fixSegments). Link and
        // code text is read for context, never written.
        // Fixing is eager, judging is lazy. A comment is fixed the moment it is
        // found, so it is usually right before it is seen; only the verdict
        // waits for the IntersectionObserver. Fixing used to wait for it too,
        // which made "fixed before it renders" a race against scrolling, and
        // left any comment it never reported unfixed for good, such as the
        // comments Reddit loads after the page has started.
        fixComment(comment) {
            Refix.known.add(comment);
            Refix.watch(comment.shadowRoot);
            this.applyFixesToTextNodes(comment);
        },

        applyFixesToTextNodes(comment) {
            captureRaw(comment);
            if (!CONFIG.ENABLE_GRAMMAR_FIXES) return;
            const body = commentBody(comment);
            if (!body) { STATS.failures.noBody++; return; }

            const blocks = new Set();
            const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
            let node;
            while ((node = walker.nextNode())) {
                if (!node.nodeValue.trim()) continue;
                if (node.parentElement?.closest(FIX_SKIP_BLOCK)) continue;
                blocks.add(blockOf(node, body));
            }

            for (const block of blocks) {
                const segments = collectSegments(block);
                const texts = segments.map(s => s.text);
                if (texts.join('').trim().length < 3) continue;
                const frozen = segments.map(s => s.frozen || !s.node);
                const { parts, corrections } = GrammarFixer.fixSegments(texts, frozen);
                if (corrections.length) {
                    STATS.paragraphsFixed++;
                    const prev = fixedBlocks.get(block);
                    fixedBlocks.set(block, {
                        before: prev ? prev.before : texts.join(''),
                        after: parts.join(''),
                        corrections: (prev ? prev.corrections : []).concat(corrections).slice(-20),
                    });
                }
                parts.forEach((text, k) => {
                    if (segments[k].node && text !== texts[k]) {
                        Refix.produced.set(segments[k].node, text);
                        segments[k].node.nodeValue = text;
                    }
                });
            }
        },

        // A strong reply that turns up after its parent was judged (Reddit
        // loads and hydrates replies late) saves the parent then, exactly as
        // it would have at judging time: verdict undone, tuxedo and hero
        // badge on, the stats moved from hidden or spared to tuxedos.
        heroArrived(reply) {
            const pid = reply.getAttribute('parentid');
            if (!pid) return;
            const parent = reply.parentElement?.closest(`shreddit-comment[thingid="${CSS.escape(pid)}"]`);
            const was = parent && unrescued.get(parent);
            if (!was || !this.isStrongReply(reply)) return;
            unrescued.delete(parent);
            const key = was.reason.split(' ')[0];
            if (was.how === 'spared') STATS.sparedByUpvotes--;
            else STATS.hidden[key] = Math.max(0, (STATS.hidden[key] || 0) - 1);
            if (was.how === 'hidden') {
                parent.classList.remove('nuked-comment');
                const ph = parent.previousElementSibling;
                if (ph?.classList.contains('nuker-placeholder')) ph.remove();
            }
            this.applyShameBadge(parent);
            this.applyHeroBadge(reply);
            if (paradeOn()) Parade.saved(parent);
        },

        processComment(comment) {
            if (comment.hasAttribute('data-processed')) return;

            if (isGone(comment)) {
                STATS.gone = (STATS.gone || 0) + 1;
                if (paradeOn()) Parade.dim(comment);
                comment.setAttribute('data-processed', 'true');
                return;
            }

            // Raw text first: the score judges what the author wrote, not
            // what the fixer made of it. An empty read is never cached: it is
            // a comment still hydrating far more often than a final answer.
            captureRaw(comment);
            const rawText   = rawTextOf.get(comment) || '';
            const cleanText = rawText.replace(/\s+/g, ' ').trim();

            if (!cleanText && !comment.hasAttribute('collapsed')) {
                const tries = textWaits.get(comment) || 0;
                if (tries < TEXT_WAIT_TRIES) {
                    textWaits.set(comment, tries + 1);
                    setTimeout(() => guarded('judge', comment, () => this.processComment(comment)), TEXT_WAIT_MS);
                    return;
                }
            }
            const seen = lookAt(comment);
            judgedMedia.set(comment, mediaKey(seen));
            if (!cleanText && !comment.hasAttribute('collapsed')) {
                // Never hide what could not be read: count it and leave it alone.
                if (!seen.wordless) {
                    STATS.failures.noText++;
                    if (paradeOn()) Parade.dim(comment);
                    comment.setAttribute('data-processed', 'true');
                    return;
                }
            }

            // Grammar fixes run before the hide decision — intentionally.
            // Do not move this after isTooShort/isTooSloppy to "skip work" on
            // comments that will be hidden. This was attempted and produces a
            // race condition: the comment is already rendered when processComment
            // runs, so there is a visible window between render and hide where
            // the comment appears unfixed. The saving is negligible; the artifact
            // is not. Every comment is fixed, replies included.
            // A comment is fixed when it is found (fixComment); this pass is
            // the safety net, and finds nothing left to do.
            this.fixComment(comment);

            const isTopLevel = !comment.parentElement?.closest('shreddit-comment');
            if (!isTopLevel) {
                comment.setAttribute('data-processed', 'true');
                return;
            }

            // Weak: collapsed (Reddit drops the text of very short comments, and
            // the collapse is itself the signal), too short, or too sloppy.
            STATS.judged++;
            // With media the picture is the point, so there is no length rule:
            // not "Short", and not "Collapsed" for having few or no words. A
            // comment Reddit itself collapsed and sent without text still is.
            const byLength = !seen.media;
            const collapsed = byLength ? !cleanText || cleanText.length < 3
                                       : !cleanText && comment.hasAttribute('collapsed');
            let reason = collapsed ? 'Collapsed' : null;
            let score = 0;
            if (!collapsed && cleanText) {
                score = GrammarService.computeScore(GrammarService.analyze(rawText));
                GrammarService.attachScoreBadge(comment, score);
                if (CONFIG.ENABLE_NUKE_BY_SCORE && score >= CONFIG.SCORE_NUKE_THRESHOLD) {
                    reason = `Slop (${score.toFixed(1)})`;
                } else if (byLength && cleanText.length < CONFIG.MIN_LENGTH) {
                    reason = `Short (${cleanText.length} chars)`;
                }
            }

            // A hero saves the thread, however awful the comment above it and
            // however popular. Upvote immunity only stops the hiding: a weak
            // comment over the threshold with no hero stays, unbadged; with a
            // hero it stays and wears the tuxedo.
            if (reason) {
                const strongReply = this.getDirectChildren(comment).find(c => this.isStrongReply(c));
                if (strongReply) {
                    this.applyShameBadge(comment);
                    this.applyHeroBadge(strongReply);
                    if (paradeOn()) Parade.saved(comment);
                } else if (this.hasUpvoteImmunity(comment)) {
                    STATS.sparedByUpvotes++;
                    unrescued.set(comment, { how: 'spared', reason });
                    if (paradeOn()) Parade.spared(comment, stampText(reason));
                } else if (paradeOn()) {
                    // The parade shows the verdict instead of carrying it out.
                    STATS.hidden[reason.split(' ')[0]]++;
                    unrescued.set(comment, { how: 'hit', reason });
                    Parade.hit(comment, stampText(reason));
                } else {
                    unrescued.set(comment, { how: 'hidden', reason });
                    this.hideComment(comment, reason);
                }
            } else if (paradeOn()) {
                // Passed. Within a quarter of either line, it barely did.
                const nearLength = byLength && cleanText.length < CONFIG.MIN_LENGTH * 1.25;
                const nearSlop   = CONFIG.ENABLE_NUKE_BY_SCORE && score >= CONFIG.SCORE_NUKE_THRESHOLD * 0.75;
                if (nearSlop)        Parade.near(comment, `SLOP ${Math.round(score)}`);
                else if (nearLength) Parade.near(comment, `${cleanText.length} CHARS`);
                else                 Parade.dim(comment);
            }

            comment.setAttribute('data-processed', 'true');
        }
    };


    // =========================================================================
    // COMMENT PROCESSOR
    // =========================================================================

    class CommentProcessor {
        constructor() {
            this.observer = new MutationObserver(this.handleMutations.bind(this));

            this.intersectionObserver = new IntersectionObserver(
                entries => {
                    entries.forEach(entry => {
                        if (entry.isIntersecting) {
                            this.intersectionObserver.unobserve(entry.target);
                            guarded('judge', entry.target, () => NukerEngine.processComment(entry.target));
                        }
                    });
                },
                { rootMargin: '200px' }
            );
        }

        start() {
            const target = document.querySelector('shreddit-app') || document.body;
            this.observer.observe(target, { childList: true, subtree: true });
            Refix.watch(target);

            document.querySelectorAll('shreddit-comment').forEach(el => guarded('fix', el, () => NukerEngine.fixComment(el)));
            document.querySelectorAll('shreddit-comment:not([data-processed])').forEach(el => {
                this.intersectionObserver.observe(el);
            });

            console.log(`Purple Tuxedo of Shame v${VERSION} active`);
            console.log(` Nuke: <${CONFIG.MIN_LENGTH} chars | Save: ${CONFIG.CHILD_MIN_LENGTH} chars / ${CONFIG.CHILD_MIN_WORDS} words`);
            console.log(` Score threshold: ${CONFIG.SCORE_NUKE_THRESHOLD} | Upvote immunity: ${CONFIG.USE_UPVOTE_IMMUNITY ? `>=${CONFIG.UPVOTE_THRESHOLD}` : 'OFF'}`);
        }

        handleMutations(mutations) {
            for (const mut of mutations) {
                for (const node of mut.addedNodes) {
                    if (node.nodeType !== Node.ELEMENT_NODE) continue;

                    // The node and everything inside it. "Load more" inserts a
                    // whole thread as one node: a comment with its replies
                    // already in it. Taking only the node left every reply
                    // unseen, never fixed and never judged.
                    const found = [...(node.matches?.('shreddit-comment') ? [node] : []),
                                   ...(node.querySelectorAll?.('shreddit-comment') || [])];
                    for (const el of found) {
                        this.intersectionObserver.observe(el);   // first: a failed fix is still judged
                        guarded('fix', el, () => NukerEngine.fixComment(el));   // now, not when it scrolls near
                        guarded('hero', el, () => NukerEngine.heroArrived(el));
                    }
                }
            }
        }
    }


    // =========================================================================
    // CSS
    // =========================================================================

    const style = document.createElement('style');
    style.textContent = `
        .nuked-comment { display: none !important; }

        .nuker-placeholder {
            color: #aaa; font-size: 0.85em; font-style: italic; padding: 6px 12px;
            margin: 4px 0; background: rgba(80,80,80,0.15);
            border-left: 2px solid #666; border-radius: 4px;
        }

        .hero-reply {
            border-left: 3px solid #ffd700 !important;
            background: rgba(255,215,0,0.03) !important;
        }
    `;
    document.head.appendChild(style);


    // =========================================================================
    // LAUNCH
    // =========================================================================

    // Undo every verdict and judge the page again with the current CONFIG.
    // Grammar fixes are left in place; scores still read rawTextOf.
    function reevaluate() {
        document.querySelectorAll('.shame-badge, .hero-badge, .grammar-score, .nuker-placeholder')
            .forEach(el => el.remove());
        document.querySelectorAll('.nuked-comment, .hero-reply').forEach(el =>
            el.classList.remove('nuked-comment', 'hero-reply'));
        if (typeof Parade !== 'undefined') Parade.clear();
        STATS = freshStats();
        unrescued = new WeakMap();
        document.querySelectorAll('shreddit-comment[data-processed]').forEach(el => {
            el.removeAttribute('data-processed');
            NukerEngine.processComment(el);
        });
    }

    if (typeof Parade !== 'undefined') { Parade.setHooks({ onChange: () => reevaluate() }); Parade.resume(); }

    // Alt-click a comment's paragraph while the parade runs to report it: a
    // fix Tux made, or one it missed. The card and basket are
    // everywhere/report.js, shared with other sites.
    function onAltClick(e) {
        if (!e.altKey || typeof Parade === 'undefined' || !Parade.active || typeof Report === 'undefined') return;
        const path = e.composedPath();
        if (path.some(n => n.hasAttribute?.('data-grammar-fixer-ui'))) return;
        const comment = path.find(n => n.tagName === 'SHREDDIT-COMMENT');
        const body = comment && commentBody(comment);
        const target = path[0];
        if (!body || target?.nodeType !== Node.ELEMENT_NODE) return;
        const textNode = document.createTreeWalker(target, NodeFilter.SHOW_TEXT).nextNode();
        if (!textNode || !body.contains(textNode)) return;
        const block = blockOf(textNode, body);
        e.preventDefault();
        e.stopPropagation();
        const rec = fixedBlocks.get(block);
        if (rec) return Report.open(block, { kind: 'fixed', ...rec }, e.clientX, e.clientY);
        const text = collectSegments(block).map(seg => seg.text).join('').trim();
        if (text) Report.open(block, { kind: 'missed', before: text, after: text, corrections: [] }, e.clientX, e.clientY);
    }
    document.addEventListener('click', onAltClick, true);
    for (const type of ['load', 'loadedmetadata'])
        document.addEventListener(type, e => {
            if (e.target?.matches?.(MEDIA)) guarded('media', ownerComment(e.target), () => mediaChanged(ownerComment(e.target)));
        }, true);

    const processor = new CommentProcessor();
    loadSettings().then(() => processor.start());

    if (hasStorage) {
        chrome.storage.onChanged.addListener((changes, area) => {
            if (area !== 'local' || !changes.tuxSettings) return;
            const next = changes.tuxSettings.newValue || {};
            for (const k of TUNABLE) CONFIG[k] = k in next ? next[k] : DEFAULTS[k];
            setSlopWeights(next.slopWeights || DEFAULT_SLOP_WEIGHTS);
            reevaluate();
        });
        chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
            if (msg?.type === 'tux-parade' && typeof Parade !== 'undefined') {
                reply(Parade.toggle());   // onChange re-judges the thread
                return;
            }
            if (msg?.type !== 'tux-stats') return;
            reply({ parade: typeof Parade !== 'undefined' ? Parade.state : null, version: VERSION, stats: STATS, config: Object.fromEntries(TUNABLE.map(k => [k, CONFIG[k]])),
                    defaults: { ...DEFAULTS, slopWeights: DEFAULT_SLOP_WEIGHTS }, slopWeights: SLOP_WEIGHTS, comments: document.querySelectorAll('shreddit-comment').length });
        });
    }

})();
