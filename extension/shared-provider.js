(() => {
const DraftwiseAnalysisModule = (() => {

const DEFAULT_MAX_CHARS = 8_000;
const DEFAULT_CONTEXT_WINDOW = 320;
function detectChangedRange(previousText, nextText) {
    if (previousText === nextText)
        return null;
    let start = 0;
    while (start < previousText.length &&
        start < nextText.length &&
        previousText.charCodeAt(start) === nextText.charCodeAt(start)) {
        start += 1;
    }
    let previousEnd = previousText.length;
    let end = nextText.length;
    while (previousEnd > start &&
        end > start &&
        previousText.charCodeAt(previousEnd - 1) === nextText.charCodeAt(end - 1)) {
        previousEnd -= 1;
        end -= 1;
    }
    return { start, end, previousEnd };
}
function moveToBoundary(text, offset, direction) {
    if (direction === "left") {
        const match = text.slice(0, offset).search(/\s+[^\s]*$/u);
        return match >= 0 ? match : offset;
    }
    const match = text.slice(offset).search(/\s/u);
    return match >= 0 ? offset + match : offset;
}
function expandRangeToContext(text, range, contextWindow = DEFAULT_CONTEXT_WINDOW) {
    const start = Math.max(0, moveToBoundary(text, Math.max(0, range.start - contextWindow), "left"));
    const end = Math.min(text.length, moveToBoundary(text, Math.min(text.length, range.end + contextWindow), "right"));
    return { ...range, start, end };
}
function expandToSafeBoundary(text, start, end, contextWindow) {
    const roughStart = Math.max(0, start - contextWindow);
    const roughEnd = Math.min(text.length, end + contextWindow);
    const leftMatches = [...text.slice(0, roughStart).matchAll(/(?:[.!?…]\s+|\n\s*)/gu)];
    const left = leftMatches[leftMatches.length - 1];
    const safeStart = left && left.index !== undefined ? left.index + left[0].length : roughStart;
    const rightMatch = text.slice(roughEnd).match(/[.!?…](?:\s|$)|\n\s*/u);
    const safeEnd = rightMatch?.index !== undefined
        ? Math.min(text.length, roughEnd + rightMatch.index + rightMatch[0].length)
        : roughEnd;
    return { start: Math.min(safeStart, start), end: Math.max(safeEnd, end) };
}
function getIncrementalAnalysisRanges(previousText, nextText, changedRange, contextWindow = DEFAULT_CONTEXT_WINDOW) {
    const previous = expandToSafeBoundary(previousText, changedRange.start, changedRange.previousEnd, contextWindow);
    const next = expandToSafeBoundary(nextText, changedRange.start, changedRange.end, contextWindow);
    return { previous, next, delta: nextText.length - previousText.length };
}
function retainUnaffectedIssues(previousIssues, ranges, nextText) {
    return previousIssues.flatMap((issue) => {
        if (issue.start < ranges.previous.end && issue.end > ranges.previous.start)
            return [];
        const shift = issue.start >= ranges.previous.end ? ranges.delta : 0;
        const start = issue.start + shift;
        const end = issue.end + shift;
        if (start < 0 || end > nextText.length || nextText.slice(start, end) !== issue.original)
            return [];
        return [{ ...issue, start, end }];
    });
}
function createAnalysisChunks(text, options = {}) {
    if (!text)
        return [];
    const maxChars = Math.max(500, options.maxChars ?? DEFAULT_MAX_CHARS);
    const contextWindow = Math.max(0, options.contextWindow ?? DEFAULT_CONTEXT_WINDOW);
    const requestedStart = Math.max(0, Math.min(text.length, options.startOffset ?? 0));
    const requestedEnd = Math.max(requestedStart, Math.min(text.length, options.endOffset ?? text.length));
    const chunks = [];
    let contentStart = requestedStart;
    while (contentStart < requestedEnd) {
        let contentEnd = Math.min(requestedEnd, contentStart + maxChars);
        if (contentEnd < requestedEnd) {
            const boundary = moveToBoundary(text, contentEnd, "left");
            if (boundary > contentStart + Math.floor(maxChars * 0.55))
                contentEnd = boundary;
        }
        if (contentEnd <= contentStart)
            contentEnd = Math.min(requestedEnd, contentStart + maxChars);
        const startOffset = Math.max(requestedStart, contentStart - contextWindow);
        const endOffset = Math.min(requestedEnd, contentEnd + contextWindow);
        chunks.push({
            id: `chunk-${contentStart}-${contentEnd}`,
            text: text.slice(startOffset, endOffset),
            startOffset,
            endOffset,
            contentStartOffset: contentStart,
            contentEndOffset: contentEnd,
        });
        contentStart = contentEnd;
    }
    return chunks;
}
/**
 * Map a range the provider returned inside a chunk back to document offsets.
 *
 * A chunk's `text` deliberately includes a context window on both sides of the
 * span it owns, so the model can see enough to judge a sentence in place. But
 * only `contentStartOffset..contentEndOffset` belongs to this chunk: the
 * neighbouring context is already owned by the adjacent chunk, and accepting a
 * finding reported there analyses the same words twice.
 *
 * Clamping to the owned span (rather than the wider sent span) is what makes
 * chunked analysis on a long document agree with a single-pass analysis. A
 * range that falls in the overlap is rejected and that chunk contributes
 * nothing for it, which is correct: the chunk that owns those words reports it.
 */
function mapRelativeRange(range, chunk, sourceText) {
    const start = chunk.startOffset + Math.floor(range.start);
    const end = chunk.startOffset + Math.floor(range.end);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start)
        return null;
    if (start < chunk.contentStartOffset || end > chunk.contentEndOffset)
        return null;
    if (start < chunk.startOffset || end > chunk.endOffset)
        return null;
    const original = sourceText.slice(start, end);
    if (!original || original !== range.original)
        return null;
    return { start, end, original };
}
function mapChunkIssue(issue, chunk, sourceText) {
    const mapped = mapRelativeRange(issue, chunk, sourceText);
    if (!mapped)
        return null;
    return { ...issue, ...mapped, chunkId: chunk.id };
}
function issueRank(issue) {
    const severity = issue.severity === "high" ? 3 : issue.severity === "medium" ? 2 : 1;
    const source = issue.source === "local" ? 0.1 : 0;
    const confidence = Number.isFinite(issue.confidence) ? issue.confidence : 0.5;
    return severity + confidence + source;
}
function intervalKeyComesBefore(left, right) {
    return left.issue.start < right.issue.start
        || (left.issue.start === right.issue.start && (left.issue.end < right.issue.end
            || (left.issue.end === right.issue.end && left.sequence < right.sequence)));
}
function intervalPriority(sequence) {
    let value = (sequence + 1) | 0;
    value ^= value << 13;
    value ^= value >>> 17;
    value ^= value << 5;
    return value >>> 0;
}
function intervalMaxEnd(node) {
    return node?.maxEnd ?? Number.NEGATIVE_INFINITY;
}
function refreshIntervalNode(node) {
    node.maxEnd = Math.max(node.entry.issue.end, intervalMaxEnd(node.left), intervalMaxEnd(node.right));
}
function rotateIntervalRight(node) {
    const next = node.left;
    if (!next)
        return node;
    node.left = next.right;
    next.right = node;
    refreshIntervalNode(node);
    refreshIntervalNode(next);
    return next;
}
function rotateIntervalLeft(node) {
    const next = node.right;
    if (!next)
        return node;
    node.right = next.left;
    next.left = node;
    refreshIntervalNode(node);
    refreshIntervalNode(next);
    return next;
}
function insertIntervalNode(root, node) {
    if (!root)
        return node;
    if (intervalKeyComesBefore(node.entry, root.entry)) {
        root.left = insertIntervalNode(root.left, node);
        if (root.left.priority < root.priority)
            return rotateIntervalRight(root);
    }
    else {
        root.right = insertIntervalNode(root.right, node);
        if (root.right.priority < root.priority)
            return rotateIntervalLeft(root);
    }
    refreshIntervalNode(root);
    return root;
}
function collectOverlappingIntervals(node, start, end, output) {
    if (!node || node.maxEnd <= start)
        return;
    if (node.left)
        collectOverlappingIntervals(node.left, start, end, output);
    if (node.entry.issue.start < end && node.entry.issue.end > start && node.entry.active && !node.entry.removed)
        output.push(node.entry);
    if (node.entry.issue.start < end)
        collectOverlappingIntervals(node.right, start, end, output);
}
function mergeAnalysisIssues(issues) {
    const candidates = issues
        .filter((item) => Number.isFinite(item.start) && Number.isFinite(item.end))
        .filter((item) => item.start >= 0 && item.end > item.start && item.original.length > 0)
        .map((item) => ({ ...item, confidence: Math.max(0, Math.min(1, item.confidence ?? 0.5)) }))
        .sort((a, b) => a.start - b.start || b.end - a.end || issueRank(b) - issueRank(a));
    const entries = [];
    const exact = new Map();
    let intervalTree = null;
    const isLive = (entry) => entry.active && !entry.removed;
    const deactivate = (entry, remove) => {
        entry.active = false;
        entry.removed ||= remove;
        const key = `${entry.issue.start}:${entry.issue.end}:${entry.issue.original.toLocaleLowerCase()}`;
        if (exact.get(key) === entry && remove)
            exact.delete(key);
    };
    for (const [sequence, candidate] of candidates.entries()) {
        const overlapping = [];
        collectOverlappingIntervals(intervalTree, candidate.start, candidate.end, overlapping);
        const key = `${candidate.start}:${candidate.end}:${candidate.original.toLocaleLowerCase()}`;
        const existingExact = exact.get(key);
        if (existingExact && isLive(existingExact)) {
            if (issueRank(candidate) > existingExact.rank) {
                deactivate(existingExact, true);
            }
            else {
                continue;
            }
        }
        const liveOverlapping = overlapping.filter(isLive);
        const bestOverlap = liveOverlapping.reduce((best, entry) => !best || entry.rank > best.rank ? entry : best, null);
        if (bestOverlap) {
            if (issueRank(candidate) <= bestOverlap.rank)
                continue;
            for (const entry of liveOverlapping)
                deactivate(entry, true);
        }
        const entry = { issue: candidate, rank: issueRank(candidate), active: true, removed: false, sequence };
        entries.push(entry);
        exact.set(key, entry);
        intervalTree = insertIntervalNode(intervalTree, { entry, priority: intervalPriority(sequence), maxEnd: candidate.end, left: null, right: null });
    }
    return entries
        .filter((entry) => !entry.removed)
        .map((entry) => entry.issue)
        .sort((a, b) => a.start - b.start || a.end - b.end);
}
class LruCache {
    values = new Map();
    limit;
    constructor(limit = 32) {
        this.limit = limit;
    }
    get(key) {
        const value = this.values.get(key);
        if (value !== undefined) {
            this.values.delete(key);
            this.values.set(key, value);
        }
        return value;
    }
    set(key, value) {
        this.values.delete(key);
        this.values.set(key, value);
        while (this.values.size > this.limit)
            this.values.delete(this.values.keys().next().value);
    }
    clear() {
        this.values.clear();
    }
    get size() {
        return this.values.size;
    }
}
function fingerprintText(text) {
    let first = 2_166_136_261;
    let second = 2_654_435_761;
    for (let index = 0; index < text.length; index += 1) {
        const code = text.charCodeAt(index);
        first = Math.imul(first ^ code, 16_777_619);
        second = Math.imul(second ^ (code + ((index & 255) << 8)), 2_246_822_519);
    }
    return `${text.length}-${(first >>> 0).toString(16)}-${(second >>> 0).toString(16)}`;
}
function createAnalysisCacheKey(text, settingsKey, range) {
    const rangeKey = range ? `${range.start}:${range.end}:${range.previousEnd}` : "full";
    return `${settingsKey}:${rangeKey}:text-${fingerprintText(text)}`;
}
function stableSerialize(value) {
    if (value === null || typeof value !== "object")
        return JSON.stringify(value);
    if (Array.isArray(value))
        return `[${value.map((item) => stableSerialize(item)).join(",")}]`;
    return `{${Object.keys(value)
        .sort()
        .filter((key) => value[key] !== undefined && !/^(?:api[-_]?key|authorization|access[-_]?token|secret|password|token)$/iu.test(key))
        .map((key) => `${JSON.stringify(key)}:${stableSerialize(value[key])}`)
        .join(",")}}`;
}
/** Deterministic, non-secret fingerprint for analysis settings. */
function createAnalysisSettingsFingerprint(settings) {
    const serialised = stableSerialize(settings);
    let hash = 2_166_136_261;
    for (let index = 0; index < serialised.length; index += 1) {
        hash ^= serialised.charCodeAt(index);
        hash = Math.imul(hash, 16_777_619);
    }
    return `settings-${(hash >>> 0).toString(16)}-${serialised.length}`;
}

return { createAnalysisChunks, expandRangeToContext, mapChunkIssue, mergeAnalysisIssues };
})();
const DraftwiseGrammarModule = (() => {
const { mergeAnalysisIssues } = DraftwiseAnalysisModule;

const clamp = (value) => Math.max(0, Math.min(100, Math.round(value)));
function preserveCase(original, replacement) {
    if (!replacement)
        return replacement;
    // A single character is trivially equal to its own uppercase form, so
    // "A" -> "an" used to take the shouting branch and produce "AN" mid-sentence.
    if (original.length > 1 && original === original.toUpperCase())
        return replacement.toUpperCase();
    if (original[0] === original[0]?.toUpperCase())
        return replacement[0].toUpperCase() + replacement.slice(1);
    return replacement;
}
function issueTextFingerprint(text) {
    let hash = 2_166_136_261;
    for (let index = 0; index < text.length; index += 1) {
        hash ^= text.charCodeAt(index);
        hash = Math.imul(hash, 16_777_619);
    }
    return (hash >>> 0).toString(36);
}
function createIssueId(ruleId, start, end, original) {
    return `${ruleId}-${start}-${end}-${issueTextFingerprint(original)}`;
}
/**
 * Fingerprints for persisted dismissal keys.
 *
 * Dismissals are written to localStorage and travel in backup files. Storing
 * the raw matched word and its surrounding sentences there leaves fragments of
 * the writer's draft in a place they never asked to be — the browser extension
 * already fingerprints its dismissal keys for exactly this reason. A fingerprint
 * keeps equality comparisons working without keeping the text.
 *
 * Anchors also need prefix/suffix comparisons so a dismissal survives edits
 * above it. Those are preserved by fingerprinting the exact window the live
 * text will be sliced to, together with its length: the stored fingerprint
 * equals the live fingerprint precisely when the old endsWith/startsWith check
 * would have been true.
 */
/** Normalised form used when recognising the same word regardless of case. */
function normaliseDismissalText(text) {
    return text.trim().toLocaleLowerCase();
}
/**
 * Deterministic, non-secret 64-bit-ish fingerprint. Two independently seeded
 * 32-bit hashes make an accidental collision vanishingly unlikely for the short
 * strings these keys carry, without pulling in a crypto dependency.
 */
function fingerprintText(text) {
    let first = 2_166_136_261;
    let second = 374_761_393;
    for (let index = 0; index < text.length; index += 1) {
        const code = text.charCodeAt(index);
        first = Math.imul(first ^ code, 16_777_619);
        second = Math.imul(second + code, 2_246_822_519);
    }
    return `${(first >>> 0).toString(36)}:${(second >>> 0).toString(36)}`;
}
function fingerprintAnchor(text) {
    return { fingerprint: fingerprintText(text), length: text.length };
}
/**
 * Match a live anchor against a stored one. Legacy keys carry the raw string;
 * new keys carry a fingerprint and the exact length of the text it covered.
 */
function anchorMatches(live, stored, side) {
    if (typeof stored === "string") {
        return side === "before" ? live.endsWith(stored) : live.startsWith(stored);
    }
    const { fingerprint, length } = stored;
    if (!Number.isSafeInteger(length) || length < 0 || length > live.length)
        return false;
    const window = side === "before" ? live.slice(live.length - length) : live.slice(0, length);
    return fingerprintText(window) === fingerprint;
}
const DEFAULT_STYLE_PREFERENCES = {
    dialect: "en-GB",
    personalDictionary: [],
    names: [],
    ignoredWords: [],
    ignoredRuleIds: [],
    reducedRuleIds: [],
    preferredTerminology: {},
    oxfordComma: true,
    allowContractions: true,
    passiveVoiceSensitivity: "normal",
    preferredSentenceLength: "balanced",
    blockedWords: [],
};
function mergePreferences(options = {}) {
    return {
        ...DEFAULT_STYLE_PREFERENCES,
        ...options,
        personalDictionary: options.personalDictionary ?? DEFAULT_STYLE_PREFERENCES.personalDictionary,
        names: options.names ?? DEFAULT_STYLE_PREFERENCES.names,
        ignoredWords: options.ignoredWords ?? DEFAULT_STYLE_PREFERENCES.ignoredWords,
        ignoredRuleIds: options.ignoredRuleIds ?? DEFAULT_STYLE_PREFERENCES.ignoredRuleIds,
        reducedRuleIds: options.reducedRuleIds ?? DEFAULT_STYLE_PREFERENCES.reducedRuleIds,
        preferredTerminology: options.preferredTerminology ?? DEFAULT_STYLE_PREFERENCES.preferredTerminology,
        blockedWords: options.blockedWords ?? DEFAULT_STYLE_PREFERENCES.blockedWords,
    };
}
function analysisNow() {
    return typeof performance !== "undefined" && typeof performance.now === "function" ? performance.now() : Date.now();
}
function diagnosticsEnabled() {
    const runtime = globalThis;
    if (runtime.DraftwiseDebug === true)
        return true;
    return typeof process !== "undefined" && process.env?.NODE_ENV !== "production";
}
function createAnalysisDiagnostics(issueCount, startedAt, engine, details = {}) {
    if (!diagnosticsEnabled())
        return undefined;
    return {
        processingMs: Math.max(0, Math.round((analysisNow() - startedAt) * 100) / 100),
        issueCount,
        engine,
        ...details,
    };
}
const TYPO_FIXES = {
    alot: "a lot",
    adn: "and",
    acheive: "achieve",
    adress: "address",
    althogh: "although",
    arguement: "argument",
    becuase: "because",
    beleive: "believe",
    basicly: "basically",
    calender: "calendar",
    comming: "coming",
    couldnt: "couldn't",
    definately: "definitely",
    definitly: "definitely",
    dont: "don't",
    equipement: "equipment",
    goverment: "government",
    enviroment: "environment",
    expecially: "especially",
    independant: "independent",
    maintainence: "maintenance",
    maintenence: "maintenance",
    occured: "occurred",
    occurence: "occurrence",
    priviledge: "privilege",
    publically: "publicly",
    recieve: "receive",
    receeve: "receive",
    reciever: "receiver",
    refered: "referred",
    reserch: "research",
    particuliar: "particular",
    seperate: "separate",
    seperated: "separated",
    seperates: "separates",
    seperating: "separating",
    sucess: "success",
    succesful: "successful",
    teh: "the",
    thier: "their",
    tommorow: "tomorrow",
    untill: "until",
    youre: "you're",
    theyre: "they're",
    wasnt: "wasn't",
    writng: "writing",
    wich: "which",
    youve: "you've",
    isnt: "isn't",
    cant: "can't",
    doesnt: "doesn't",
    shouldnt: "shouldn't",
    repeatd: "repeated",
    repeatdly: "repeatedly",
    seperately: "separately",
    writting: "writing",
    accomodate: "accommodate",
    begining: "beginning",
    commited: "committed",
    embarass: "embarrass",
    responsability: "responsibility",
    tommorrow: "tomorrow",
    writen: "written",
    // Words the compact lexicon does not carry, so the fuzzy suggester was
    // reaching past them for the nearest shape it did have. Each of these is a
    // valid English word being corrected into a different valid English word:
    //   "settling" -> "setting"  and  "won" (past tense of win) -> "own".
    // Both are ordinary prose, and a spelling checker that rewrites correct words
    // is worse than one that misses a typo: the writer stops trusting the rule
    // that catches the genuine slips. Listing them here stops the fuzzy path from
    // being consulted at all, which is the only place the suggestion was made.
    settling: "settling",
    settle: "settle",
    settles: "settles",
    settled: "settled",
    won: "won",
    wins: "wins",
    winning: "winning",
    winner: "winner",
    winners: "winners",
};
/**
 * TYPO_FIXES entries that are only a missing apostrophe.
 *
 * In a draft written entirely without letter case the writer has abandoned
 * apostrophes along with capitals ("dont", "couldnt", "youre"), so
 * suggesting one back is register noise, not a correction: the same draft
 * leaves "thats", "ive" and "ill" unflagged, and flagging only the subset
 * that happens to sit in TYPO_FIXES is arbitrary. Genuine misspellings
 * ("recieve", "seperate") are still corrected in that register, because a
 * wrong letter is a slip in any register. See isUncasedDraft.
 */
const REGISTER_CONTRACTIONS = new Set([
    "couldnt", "dont", "doesnt", "shouldnt", "wasnt", "isnt", "cant",
    "youre", "theyre", "youve",
]);
// Keep the common lexicon inline so the web app and extension share exactly the same
// local checker. The core list is ordered by frequency; the extended list adds useful
// vocabulary without shipping a multi-megabyte general-purpose dictionary.
const SPELLING_CORE = `
the be to of and a in that have I it is for not on with he as you do at this but his by from they we say her she or an will my one all would there their what so up out if about who get which go me when make made can like time no just him know take people into year your good some could them see other than then now look only come its over think also back after use two how our work first well way even new want because these give day most us
thing man world life hand part child eye woman place week case point government company number group problem fact home water room mother area money story month lot right study book job word business issue side kind head house service friend power hour game line end member law car city community name president team minute idea kid body information nothing ago lead social understand whether watch together follow parent stop face anything create late speak read level allow add start change offer remember love help move live believe hold bring happen write provide sit stand lose pay meet include continue set learn turn start show hear play run might should mean keep let begin seem help talk receive
research evidence analysis method methodology result results finding findings data theory sample study academic article paper source citation references conclusion argument explain explanation question answer describe description compare contrast therefore however while although because process system model example report review draft edit writing writer reader sentence paragraph heading title grammar spelling punctuation clarity concise concise clarity simple direct formal professional general technical audience intent tone quality accurate correct safe private local device browser extension application software code package function variable service provider endpoint request response network timeout error test tests benchmark build release project repository version dependency documentation security privacy permission origin host domain field input form textarea content
api key token access authentication authorization credential password secret private username login account pin otp cvv cvc card payment currency percent percentage date email url link filename identifier id uuid ticket reference model version openai anthropic google gemini claude llama
useful helpful careful thoughtful clear strong confident friendly neutral casual formal active passive readable readability engagement consistency terminology preference preferred dictionary ignore ignored names contractions apostrophe hyphen unicode technical vocabulary frequency candidate distance rank
analyse analysed analysing centre colour favour organise organised organisation recognise travelled behaviour licence
analyze analyzed analyzing center color favor organize organized organization recognize traveled behavior license
javascript typescript python java rust go html css json xml sql api sdk npm node react nextjs browser chrome firefox cloudflare worker workers github git commit branch pull request continuous integration deploy deployment server client frontend backend database storage cache worker queue
quick brown fox jumps lazy dog hello thanks please welcome ready carefully interesting draftwise assistant improve improvement suggestion suggestions accept dismiss rewrite rewrites alternative alternatives document documents text words word you're we're they're don't can't won't isn't it's that's couldn't wouldn't shouldn't
`.trim().split(/\s+/u);
const SPELLING_EXTENDED = `
ability able absence absolute absolutely abstract abundant accelerate acceptable access accident accompany accomplish achievement acknowledge acquire across action activate activity actual adapt adequate adjust administration admire admission adopt advance advantage advertise advice advise affect afford afraid agency agenda aggressive agriculture aircraft alarm album alcohol alert allocate allowance alter alternative ambitious analyse announcement annual anticipate anxiety apartment apparent appeal appearance application appoint appreciate approach appropriate approval argue arise arrangement arrival aspect assemble assess assessment assign assistance assumption assure atmosphere attach attempt attention attitude attorney attract attractive audience author authority automatic available average avoid awareness balance barrier basic basis battery beautiful behaviour belief belong benefit beside bicycle biology boundary branch bravery breathe brilliant budget calculate campaign candidate capability capacity capture category celebrate challenge champion channel chapter character charity chemical circumstance citizen clarify classic climate clinical combine comfortable command comment commercial communicate communication competition competitive complaint complete complex component compose composition compromise concentration concept conclude condition conference confidence confirm conflict connect consequence conservative consider consistent constant construct consumer contain contemporary content contract contribute convenient coordinate corporation creative crisis criterion crucial curious current customer damage database deadline debate decade decline dedicate defend define definite demonstrate deny department depend deposit derive destination detail detect determine device diagram digital dimension direction discover discussion display distance distinct distribute district diverse document duration dynamic earn editorial efficient element eliminate emerge emphasis emotional employ employee enable encounter encourage energy engine enhance enormous ensure enterprise entertain entire enthusiasm equivalent establish estimate ethics evaluate evidence exact examine exception exchange exclude execute exhibit expand expectation expense experience experiment expert export expose express extension external factor failure familiar fashion feature feedback festival fiction finance flexible flight flourish focus foreign formal foundation framework frequent function fundamental gain gallery gender generate generation generous geography global govern guidance habit handle hardware healthy hesitate highlight historical honest honour hospital household however hygiene ideal identify illustrate image imagination immediate implement implication importance impressive improve incentive incident include income indicate individual industry inevitable influence initial innovate inquiry insight inspect install instance instead institute integrate intelligence intend intense interact interest internal international interpret interrupt introduce invest investigate involve isolate issue item journey judge justice junior keyboard laboratory language launch layer legal legacy length lesson liberal library licence lifetime likely limit liquid literature locate logical loyalty maintain maintenance manage manner manual manufacture margin market material mature maximum measure mechanism media medicine mention mental method migrate minimum minor mission mobile moderate modern monitor motivate multiple mutual native natural nearby negotiate negative negotiate network neutral notice notion objective obtain obvious occasion official operate opportunity option ordinary organise outcome overall participate partner particular pattern perceive perform permission perspective phase physical policy position positive potential practice precise predict prefer prepare present previous primary principle privacy proceed process produce professional progress project promote propose protect psychology publish purchase pursue quality quarter question rapid rarely react realistic reason recommend recover reduce refer reflect region register regular reject release relevant reliable remain remove replace represent require residence resolve resource respond responsibility restrict retail reveal revise routine safety sample satisfy schedule scope secure segment select sensitive sequence separate serious significant similar simple sincere since single situation sketch solution source specific stable standard statement strategic strategy strengthen structure submit substantial succeed sufficient suggest support survey symbol technical technique technology temporary tension terminology terminal theme thorough thought throughout topic transform transition translate transport trend typical unique update useful valid value variable various vehicle version virtual visible vision visual volume volunteer warn whereas whole widely willing window within without wonder workflow worthy writing wrong youth
`.trim().split(/\s+/u);
const SPELLING_COMMON = `
above across again against almost already always among another anyone anything appear around ask away become before behind below between both call called country customer enough event example effect experience family far few final find following full future great help has history important including interface interfaces later least loose lunch main matter matters message much must need never next note often once open original others own plan possible practical probably question rather reason real recent right same saw send several something sometimes specific step still sure task team tell than though through today under user users usually value was why yet are aspects act box changer close contact being
`.trim().split(/\s+/u);
const SPELLING_COMMON_EXTRA = [
    "stay",
    "calm", "context", "aim", "term", "discussing", "serves", "three", "causal", "table", "participants",
    "were", "interval", "strength", "specifies", "experimental", "held", "coverage", "here", "manager",
    "proposal", "cost", "consultant", "approved", "analyst", "director", "approves", "log", "coordinator",
    "participant", "site", "obsolete", "preview", "optional", "routing", "mode", "raw", "hook", "practise",
    "eight", "map", "traveller", "season", "match", "more", "series", "merge", "acceptance",
    "age", "built", "cautious", "care", "circulate", "classify", "cover", "directory", "exposure", "four", "last",
    "lake", "left", "marked", "median", "near", "nine", "old", "plain", "plate", "plot", "preserved", "product",
    "rate", "rain", "readings", "reaction", "reproduce", "reserves", "rest", "retain", "road", "scan", "scheduler", "send",
    "along", "began", "bell", "boat", "bread", "coat", "done", "each", "gave", "hill", "light", "list", "long", "loop", "may",
    "became", "clean", "meal", "normal", "operator", "pace", "page", "park", "preserves", "reach", "recovery", "space", "stale", "state", "stone", "style", "train", "wall", "wind",
    "specified", "taken", "ten", "tide", "tour", "transfer", "warm",
];
const SPELLING_UNICODE = `
café naïve résumé fiancée jalapeño façade coöperate déjà touché protégé über voilà mañana señor São München Zürich Łódź Αθήνα Москва 東京 北京
`.trim().split(/\s+/u);
// Words that are valid English but were absent from the compact lexicon. Without
// them the fuzzy suggester "corrected" them to an edit-distance neighbour, which
// turned ordinary prose into a stream of false positives (web -> we, load -> lead).
const SPELLING_COMMON_GAP = `
web website websites app apps load loads loaded loading loading such where whereas pure purity size sizes sized logic file files filed filing fill fills filled filling filler fillers
logical logic string strings grown grows grow stats stat lint linters retail retailer detail details detailed met
bit bits cut cuts hit hits teas tea peace peaceful witch witches breath breathe breathed retention retain retained
uncertain uncertainty evaluator evaluators evaluate evaluates evaluated balancer balancing balance balanced
store stores stored storage slow slower slowest fast faster fastest render renders rendered rendering renders
simply simple simply row rows remote remotely broad broadly narrow narrower national nationally send sends sent
sound sounds source sources serve serves served serve server servers client clients
sent send sense sense significant significantly
main mainly mainly plane planes plain plainly scale scales scope scopes
imply implies implied supply supplies supplied
whether whither weather whether
injection inject injected
distinct distinctly distinction
extract extracts extracted
construct constructs constructed
instruct instructs instructed instruction instructions
respect respects respected
inspect inspects inspected inspection
suspect suspects suspected
aspect aspects aspect
perspective perspectives
transport transports transported
important importance
register registers registered registration
remain remains remained
contain contains contained
maintain maintains maintained maintenance
obtain obtains obtained
retain retains retaining
certain certainty certainly
current currently currently
recent recently
present presence
presently
content contents contextual
context contexts contextual
consequently
according accordingly
acquire acquires acquired
require requires required requirement requirements
inquire inquires inquired inquiry inquiries
ensure ensures ensured
endure endures endured
cure cures cured
pure purely
during
above
below
across
along
around
behind
between
among
against
toward towards
upon
within
without
billion million thousand
plenty plenty
enough enough
nearly nearly
highly highly
widely widely
similarly similarly
usually usually
especially especially
particularly particularly
generally generally
recently
immediately immediately
previously previously
recently
currently currently
likely likely
unlike unlike
proper properly
properly
similar similarly
particular particularly
specific specifically
correct correctly
incorrect incorrectly
exact exactly
approximately approximately
accurately accurately
carefully carefully
easily easily
quickly quickly
quietly quietly
hardly hardly
barely barely
mostly mostly
largely largely
rarely rarely
seldom seldom
settings setting
score scores scoring scored
flow flows flowing flowed
analytics analytic
com coms
https https
url urls
html css json xml sql
localhost localhost
config configs
receiver receivers sender senders
written write writers writing
successful successfully success successes
responsibility responsibilities responsible
embarrass embarrasses embarrassed embarrassing
independent independently independence
especially
privilege privileges privileged
publicly public
definitely definite
accommodate accommodates accommodating
beginning begin begins
maintenance maintain maintains maintained
government governments
environment environments environmental
address addresses addressed
separate separates separated separation
tomorrow
calendar calendars
argument arguments
belief beliefs
receive receives received receiving
repeat repeats repeating repeated repeats
region regions regional
instance instances
traffic
healthy
finish finishes finished
grow grows growing grown
use uses used using
any anybody anything anywhere
top
tree
god
cat
raise raises raised raising
steep steeper
teen
sell sells seller sellers shell shells spell spells smell smells swell swells
asset assets pot latter compliant tie tied ties tying
booth brook acre butt dad sue sued sues suing
tee tees thee opt opts opted opting amp amps
licensee licensees fly flies flying flew ass asses
curse curses cursed cursing nay lien liens tow tows towed towing
fat fats barley urn urns clam clams coed coeds pap aft
travel travels traveled traveling traveller travellers travelling traveler travelers
`.trim().split(/\s+/u);
const CONTRACTIONS = new Set([
    "aren't", "can't", "couldn't", "didn't", "doesn't", "don't", "hadn't", "hasn't", "haven't", "he'd", "he'll", "he's",
    "i'd", "i'll", "i'm", "i've", "isn't", "it'd", "it'll", "it's", "let's", "mightn't", "mustn't", "shan't", "she'd",
    "she'll", "she's", "shouldn't", "that's", "there's", "they'd", "they'll", "they're", "they've", "wasn't", "we'd", "we'll",
    "we're", "we've", "weren't", "what's", "where's", "who's", "won't", "wouldn't", "you'd", "you'll", "you're", "you've",
]);
const ARTICLE_AN_EXCEPTIONS = new Set(["heir", "heirloom", "honest", "honestly", "honour", "honours", "honor", "hour", "hourly"]);
const ARTICLE_A_SOUND_PREFIXES = /^(?:euro|ewe|one|once|uni|use|user|usual|utensil|ubiquit|u[nr]i)/u;
const KEYBOARD_NEIGHBOURS = {
    a: "qwsz", b: "vghn", c: "xdfv", d: "serfcx", e: "wrsd", f: "drtgvc", g: "ftyhbv", h: "gyujnb", i: "ujk", j: "huikmn", k: "jiolm", l: "kop", m: "njk", n: "bhjm", o: "iklp", p: "ol", q: "wa", r: "edft", s: "awedxz", t: "rfgy", u: "yhji", v: "cfgb", w: "qase", x: "zsdc", y: "tugh", z: "asx",
};
const DIALECT_VARIANTS = {
    analyze: { "en-GB": "analyse", "en-US": "analyze" },
    analyzed: { "en-GB": "analysed", "en-US": "analyzed" },
    analyzing: { "en-GB": "analysing", "en-US": "analyzing" },
    center: { "en-GB": "centre", "en-US": "center" },
    color: { "en-GB": "colour", "en-US": "color" },
    favor: { "en-GB": "favour", "en-US": "favor" },
    organize: { "en-GB": "organise", "en-US": "organize" },
    organized: { "en-GB": "organised", "en-US": "organized" },
    organization: { "en-GB": "organisation", "en-US": "organization" },
    recognize: { "en-GB": "recognise", "en-US": "recognize" },
    traveled: { "en-GB": "travelled", "en-US": "traveled" },
    behavior: { "en-GB": "behaviour", "en-US": "behavior" },
    license: { "en-GB": "licence", "en-US": "license" },
    catalogue: { "en-GB": "catalogue", "en-US": "catalog" },
    cancelled: { "en-GB": "cancelled", "en-US": "canceled" },
    defence: { "en-GB": "defence", "en-US": "defense" },
    favourite: { "en-GB": "favourite", "en-US": "favorite" },
    fulfil: { "en-GB": "fulfil", "en-US": "fulfill" },
    labelled: { "en-GB": "labelled", "en-US": "labeled" },
    // No unconditional metre/meter entry. The unit is "metre" in British
    // English but the device is "meter" in both variants, so "A parking meter
    // took coins" was rewritten to "metre" — not a dialect preference, just
    // wrong. The word alone cannot tell them apart, so only a measurement
    // context (a numeral or square/cubic before it) earns the British spelling.
    // See METER_UNIT_CONTEXT and contextualDialectReplacement.
    practise: { "en-GB": "practise", "en-US": "practice" },
    programme: { "en-GB": "programme", "en-US": "program" },
    theatre: { "en-GB": "theatre", "en-US": "theater" },
    travelling: { "en-GB": "travelling", "en-US": "traveling" },
    traveler: { "en-GB": "traveller", "en-US": "traveler" },
    travelers: { "en-GB": "travellers", "en-US": "travelers" },
    optimise: { "en-GB": "optimise", "en-US": "optimize" },
    prioritise: { "en-GB": "prioritise", "en-US": "prioritize" },
    specialise: { "en-GB": "specialise", "en-US": "specialize" },
};
const CONTEXTUAL_DIALECT_WORDS = new Set(["license", "licence", "practice", "practise", "program", "programme", "meter", "meters", "metre", "metres"]);
// Words before "meter"/"meters" that remove the device reading, leaving only
// the unit: "ran 5 meters", "a 100 meter dash", "ten square meters". A bare
// "a meter" or "parking meter" stays untouched — the device is "meter" in
// both variants. Numerals are tested directly (the tokenizer splits "3.5"
// into "3" and "5", and either half still proves a measurement follows).
const METER_UNIT_CONTEXT = new Set(["square", "cubic"]);
const DIALECT_VERB_CONTEXT = new Set(["i", "you", "we", "they", "he", "she", "it", "to", "will", "would", "can", "could", "may", "might", "must", "should", "shall"]);
const DIALECT_NOUN_CONTEXT = new Set(["a", "an", "the", "my", "your", "our", "their", "this", "that", "driving", "software", "business", "professional", "commercial", "export", "operating", "training", "television", "tv", "radio", "loyalty", "rehabilitation", "education", "educational", "arts", "concert", "event"]);
const PROGRAMME_COMPUTING_CONTEXT = new Set(["computer", "software", "code", "coding", "programming", "developer", "application", "app", "script", "source", "compile", "compiler", "debug", "debugging", "api", "machine", "algorithm", "database", "terminal", "runtime", "python", "javascript"]);
const PROGRAMME_NON_COMPUTING_CONTEXT = new Set(["training", "television", "tv", "radio", "loyalty", "rehabilitation", "education", "educational", "arts", "concert", "event", "theatre"]);
const FILLER_WORDS = new Set([
    "actually",
    "basically",
    "just",
    "obviously",
    "really",
    "simply",
    "somewhat",
]);
const WORDINESS = [
    ["in order to", "to"],
    ["at this point in time", "now"],
    ["due to the fact that", "because"],
    ["a number of", "many"],
    ["in the event that", "if"],
    ["for the purpose of", "to"],
    ["in close proximity to", "near"],
    ["make a decision", "decide"],
    ["made a decision", "decided"],
    ["come to a conclusion", "conclude"],
];
const CLICHES = [
    ["at the end of the day", "ultimately"],
    ["think outside the box", "think creatively"],
    ["low-hanging fruit", "easy opportunities"],
    ["moving forward", "next"],
    ["game changer", "major improvement"],
];
const VAGUE_WORDS = new Set(["thing", "things", "stuff", "somehow", "various", "aspects"]);
const INTENSIFIERS = new Set(["very", "extremely", "incredibly", "totally", "absolutely", "highly"]);
const VERB_HINTS = new Set([
    "be", "is", "are", "was", "were", "have", "has", "had", "do", "does", "did", "make", "write", "keep",
    "use", "build", "show", "tell", "need", "want", "can", "should", "will", "may", "might", "could",
]);
const COMMON_WORDS = new Set([
    "a", "an", "and", "are", "as", "at", "be", "by", "for", "from", "has", "have", "in", "is", "it",
    "of", "on", "or", "that", "the", "this", "to", "was", "were", "with", "you", "your", "we", "our",
]);
/**
 * Contraction handling shared by the style rule, the outline note and the
 * local rewrite engine, so all three agree on what counts as a contraction
 * and how it expands.
 */
const UNAMBIGUOUS_EXPANSIONS = {
    "aren't": "are not",
    "can't": "cannot",
    "couldn't": "could not",
    "didn't": "did not",
    "doesn't": "does not",
    "don't": "do not",
    "hadn't": "had not",
    "hasn't": "has not",
    "haven't": "have not",
    "he'll": "he will",
    "i'll": "I will",
    "i'm": "I am",
    "i've": "I have",
    "isn't": "is not",
    "it'll": "it will",
    "let's": "let us",
    "mightn't": "might not",
    "mustn't": "must not",
    "shan't": "shall not",
    "she'll": "she will",
    "shouldn't": "should not",
    "they'll": "they will",
    "they're": "they are",
    "they've": "they have",
    "wasn't": "was not",
    "we'll": "we will",
    "we're": "we are",
    "we've": "we have",
    "weren't": "were not",
    "won't": "will not",
    "wouldn't": "would not",
    "you'll": "you will",
    "you're": "you are",
    "you've": "you have",
};
const AMBIGUOUS_IS_HAS = new Set(["he's", "she's", "it's", "that's", "there's", "what's", "where's", "who's"]);
const AMBIGUOUS_WOULD_HAD = new Set(["he'd", "i'd", "it'd", "she'd", "they'd", "we'd", "you'd"]);
const IRREGULAR_PARTICIPLES = new Set([
    "been", "become", "begun", "beaten", "bitten", "blown", "borne", "bought", "broken",
    "brought", "built", "caught", "chosen", "come", "done", "drawn", "driven", "drunk", "eaten",
    "fallen", "felt", "flown", "forgotten", "found", "frozen", "given", "gone", "got", "gotten",
    "grown", "had", "heard", "held", "hidden", "kept", "known", "laid", "lain", "led", "left",
    "lost", "made", "meant", "met", "mistaken", "overcome", "overtaken", "paid", "ridden", "rung",
    "risen", "run", "said", "seen", "sent", "shaken", "shown", "shrunk", "sung", "sunk", "spoken",
    "spent", "sprung", "stolen", "stunk", "sworn", "swum", "taken", "taught", "thought",
    "thrown", "told", "torn", "undergone", "undertaken", "understood", "withdrawn", "woken", "won",
    "worn", "written",
]);
const REGULAR_PARTICIPLES = new Set([
    "accepted", "achieved", "added", "agreed", "answered", "appeared", "applied", "arranged",
    "arrived", "asked", "avoided", "based", "called", "changed", "checked", "closed", "completed",
    "considered", "continued", "covered", "created", "decided", "delivered", "described",
    "designed", "developed", "discussed", "ended", "expected", "failed", "finished", "followed",
    "happened", "helped", "hoped", "improved", "included", "increased", "joined", "learned",
    "liked", "listed", "listened", "lived", "located", "looked", "loved", "managed", "moved", "needed",
    "noticed", "offered", "opened", "organized", "passed", "planned", "played", "preferred",
    "prepared", "presented", "produced", "provided", "published", "reached", "received",
    "recommended", "recorded", "reduced", "refused", "remained", "remembered", "reported",
    "returned", "saved", "seemed", "served", "shared", "showed", "started", "stayed", "stopped",
    "studied", "suggested", "supported", "talked", "tried", "turned", "updated", "used",
    "visited", "wanted", "watched", "worked",
]);
// Participles that read as adjectives or passive states after "it's": "it's
// done", "it's based in Leeds", "it's supposed to". They take "is", not "has".
const IT_IS_ADJECTIVAL = new Set([
    "accepted", "agreed", "allowed", "arranged", "based", "broken", "built", "closed", "concerned",
    "confused", "considered", "covered", "created", "decided", "designed", "detailed", "done",
    "dressed", "excited", "expected", "experienced", "filled", "finished", "gone", "included",
    "interested", "involved", "known", "limited", "listed", "loaded", "located", "lost", "made",
    "married", "open", "organized", "packed", "planned", "pleased", "prepared", "published",
    "qualified", "ready", "recommended", "recorded", "related", "required", "satisfied", "seated",
    "skilled", "stuck", "suggested", "supposed", "surprised", "talented", "tired", "trapped",
    "updated", "used", "worried", "written",
]);
// Participles that take "is" before "to": "is expected to", "is allowed to",
// "is known to". Active perfects ("has begun to", "has decided to") are not here.
const IS_BEFORE_TO = new Set([
    "accepted", "allowed", "arranged", "based", "built", "considered", "covered", "created",
    "designed", "expected", "found", "given", "heard", "held", "kept", "known", "left", "limited",
    "located", "made", "meant", "paid", "prepared", "published", "qualified", "recommended",
    "recorded", "related", "required", "said", "seen", "sent", "shown", "supposed", "taken",
    "thought", "told", "understood", "updated", "used", "written",
]);
// "made of", "known for", "designed in": a following preposition marks the
// passive/adjectival reading rather than the perfect.
const PREPOSITION_AFTER_PARTICIPLE = new Set(["of", "from", "in", "by", "for", "with", "as", "at", "on", "about"]);
const PASSIVE_PREPOSITION_PARTICIPLES = new Set([
    "accepted", "agreed", "allowed", "arranged", "based", "built", "concerned", "considered",
    "covered", "created", "decided", "designed", "detailed", "dressed", "expected", "experienced",
    "filled", "included", "interested", "involved", "known", "limited", "listed", "loaded",
    "located", "made", "married", "organized", "packed", "planned", "prepared", "published",
    "qualified", "recommended", "recorded", "related", "required", "seated", "skilled", "stuck",
    "suggested", "supposed", "talented", "trapped", "updated", "used", "written",
]);
// Participles that read as adjectives when nothing follows them: "He's done.",
// "He's based." They take "is" at the end of a clause.
const ADJECTIVAL_AT_END = new Set([
    "allowed", "based", "broken", "closed", "concerned", "confused", "covered", "detailed",
    "done", "dressed", "drunk", "excited", "expected", "experienced", "filled", "finished",
    "gone", "included", "interested", "involved", "known", "limited", "listed", "loaded",
    "located", "lost", "married", "open", "organized", "packed", "pleased", "prepared",
    "qualified", "ready", "related", "required", "satisfied", "seated", "skilled", "stuck",
    "supposed", "surprised", "talented", "tired", "trapped", "used", "worried",
]);
const SKIPPED_BEFORE_PARTICIPLE = new Set([
    "not", "never", "always", "just", "already", "recently", "often", "sometimes", "rarely",
    "still", "ever", "also", "probably", "likely", "certainly", "definitely", "actually",
    "really", "only", "even", "once", "twice", "now", "then", "soon", "yet", "almost", "nearly",
    "quite", "simply", "merely", "finally", "eventually", "clearly", "obviously", "apparently",
    "reportedly", "supposedly",
]);
function normalise(value) {
    return value.toLocaleLowerCase().replaceAll("’", "'");
}
function isContraction(value) {
    return CONTRACTIONS.has(normalise(value));
}
function applyCase(original, expansion) {
    if (original.length > 1 && original === original.toUpperCase())
        return expansion.toUpperCase();
    if (/^i['’]/u.test(original) || original[0] === original[0]?.toUpperCase()) {
        return expansion[0].toUpperCase() + expansion.slice(1);
    }
    return expansion;
}
function followingWords(followingText) {
    return (followingText.toLocaleLowerCase().replaceAll("’", "'").match(/[\p{L}]+(?:'[\p{L}]+)*/gu) ?? []).slice(0, 6);
}
function nextSignificantIndex(words) {
    for (let index = 0; index < words.length; index += 1) {
        if (SKIPPED_BEFORE_PARTICIPLE.has(words[index]))
            continue;
        return index;
    }
    return -1;
}
function isParticiple(word) {
    return IRREGULAR_PARTICIPLES.has(word) || REGULAR_PARTICIPLES.has(word);
}
function takesHas(next, afterNext, immediate) {
    if (!isParticiple(next))
        return false;
    if (immediate && afterNext === "" && ADJECTIVAL_AT_END.has(next))
        return false;
    if (afterNext === "to" && IS_BEFORE_TO.has(next))
        return false;
    if (PREPOSITION_AFTER_PARTICIPLE.has(afterNext) && PASSIVE_PREPOSITION_PARTICIPLES.has(next))
        return false;
    return true;
}
function takesHad(next, afterNext) {
    if (!isParticiple(next))
        return false;
    if (afterNext === "to" && IS_BEFORE_TO.has(next))
        return false;
    if (PREPOSITION_AFTER_PARTICIPLE.has(afterNext) && PASSIVE_PREPOSITION_PARTICIPLES.has(next))
        return false;
    return true;
}
/**
 * Expand one contraction, using the words that follow it to choose between
 * "is"/"has" and "would"/"had" where the contraction is ambiguous.
 */
function expandContraction(value, followingText = "") {
    const lower = normalise(value);
    if (!CONTRACTIONS.has(lower))
        return null;
    const unambiguous = UNAMBIGUOUS_EXPANSIONS[lower];
    if (unambiguous)
        return applyCase(value, unambiguous);
    const words = followingWords(followingText);
    const nextIndex = nextSignificantIndex(words);
    const next = nextIndex >= 0 ? words[nextIndex] : "";
    const afterNext = nextIndex >= 0 ? (words[nextIndex + 1] ?? "") : "";
    if (AMBIGUOUS_IS_HAS.has(lower)) {
        const stem = lower.slice(0, -2);
        const immediate = nextIndex === 0;
        if (lower === "it's") {
            if (immediate && IT_IS_ADJECTIVAL.has(next))
                return applyCase(value, `${stem} is`);
            return applyCase(value, takesHas(next, afterNext, immediate) ? `${stem} has` : `${stem} is`);
        }
        return applyCase(value, takesHas(next, afterNext, immediate) ? `${stem} has` : `${stem} is`);
    }
    if (AMBIGUOUS_WOULD_HAD.has(lower)) {
        const stem = lower.slice(0, -2);
        return applyCase(value, takesHad(next, afterNext) ? `${stem} had` : `${stem} would`);
    }
    return null;
}
const CONTRACTION_PATTERN = /(?<![\p{L}\p{N}])[\p{L}]+['’][\p{L}]+(?![\p{L}\p{N}])/gu;
/** Expand every contraction in a passage, leaving everything else untouched. */
function expandContractions(text) {
    return text.replace(CONTRACTION_PATTERN, (match, offset, whole) => {
        const following = whole.slice(offset + match.length, offset + match.length + 80);
        return expandContraction(match, following) ?? match;
    });
}
function contractionCase(original, contraction) {
    if (original.length > 1 && original === original.toUpperCase())
        return contraction.toUpperCase();
    if (original[0] === original[0]?.toUpperCase())
        return contraction[0].toUpperCase() + contraction.slice(1);
    return contraction;
}
const FORMAL_FORMS = [
    [/\bcannot\b/giu, "can't"],
    [/\bwill not\b/giu, "won't"],
    [/\bshall not\b/giu, "shan't"],
    [/\bmight not\b/giu, "mightn't"],
    [/\bmust not\b/giu, "mustn't"],
    [/\bdo not\b/giu, "don't"],
    [/\bdoes not\b/giu, "doesn't"],
    [/\bdid not\b/giu, "didn't"],
    [/\bis not\b/giu, "isn't"],
    [/\bare not\b/giu, "aren't"],
    [/\bwas not\b/giu, "wasn't"],
    [/\bwere not\b/giu, "weren't"],
    [/\bhave not\b/giu, "haven't"],
    [/\bhas not\b/giu, "hasn't"],
    [/\bhad not\b/giu, "hadn't"],
    [/\bcould not\b/giu, "couldn't"],
    [/\bwould not\b/giu, "wouldn't"],
    [/\bshould not\b/giu, "shouldn't"],
    [/\bI am\b/gu, "I'm"],
    [/\bI will\b/gu, "I'll"],
    [/\bI would\b/gu, "I'd"],
    [/\byou are\b/giu, "you're"],
    [/\byou will\b/giu, "you'll"],
    [/\byou would\b/giu, "you'd"],
    [/\bwe are\b/giu, "we're"],
    [/\bwe will\b/giu, "we'll"],
    [/\bwe would\b/giu, "we'd"],
    [/\bthey are\b/giu, "they're"],
    [/\bthey will\b/giu, "they'll"],
    [/\bthey would\b/giu, "they'd"],
    [/\bhe is\b/giu, "he's"],
    [/\bhe will\b/giu, "he'll"],
    [/\bhe would\b/giu, "he'd"],
    [/\bshe is\b/giu, "she's"],
    [/\bshe will\b/giu, "she'll"],
    [/\bshe would\b/giu, "she'd"],
    [/\bit is\b/giu, "it's"],
    [/\bit will\b/giu, "it'll"],
    [/\bit would\b/giu, "it'd"],
    [/\bthat is\b/giu, "that's"],
    [/\bthere is\b/giu, "there's"],
    [/\bwhat is\b/giu, "what's"],
    [/\bwho is\b/giu, "who's"],
    [/\bwhere is\b/giu, "where's"],
];
const HAVE_FORMS = [
    [/\bI have\b/gu, "I've"],
    [/\byou have\b/giu, "you've"],
    [/\bwe have\b/giu, "we've"],
    [/\bthey have\b/giu, "they've"],
    [/\bhe has\b/giu, "he's"],
    [/\bshe has\b/giu, "she's"],
    [/\bit has\b/giu, "it's"],
    [/\bthat has\b/giu, "that's"],
    [/\bthere has\b/giu, "there's"],
    [/\bwhat has\b/giu, "what's"],
    [/\bwho has\b/giu, "who's"],
    [/\bwhere has\b/giu, "where's"],
];
/** Contract formal wording for a casual register, keeping sentence case. */
function contractFormal(text) {
    let result = text;
    for (const [pattern, contraction] of FORMAL_FORMS) {
        result = result.replace(pattern, (match) => contractionCase(match, contraction));
    }
    for (const [pattern, contraction] of HAVE_FORMS) {
        result = result.replace(pattern, (match, offset, whole) => {
            const following = whole.slice(offset + match.length, offset + match.length + 80);
            const words = followingWords(following);
            const nextIndex = nextSignificantIndex(words);
            const next = nextIndex >= 0 ? words[nextIndex] : "";
            const afterNext = nextIndex >= 0 ? (words[nextIndex + 1] ?? "") : "";
            if (!takesHas(next, afterNext, nextIndex === 0))
                return match;
            return contractionCase(match, contraction);
        });
    }
    return result;
}
const WORD_PATTERN = /[\p{L}\p{N}]+(?:['’\-][\p{L}\p{N}]+)*/gu;
function tokensIn(text, offset = 0) {
    return [...text.matchAll(WORD_PATTERN)].map((match) => ({
        value: match[0],
        lower: match[0].toLocaleLowerCase(),
        start: offset + (match.index ?? 0),
        end: offset + (match.index ?? 0) + match[0].length,
    }));
}
/**
 * Words whose full stop does not end a sentence.
 *
 * Without this, "Mr. smith", "Dr. jones", "St. mary parish", "etc. the rest"
 * and "vs. the other option" were all reported as lowercase sentence starts,
 * at 0.99 confidence, counting against correctness.
 */
const SENTENCE_ABBREVIATIONS = new Set([
    "mr", "mrs", "ms", "dr", "prof", "sr", "jr", "st", "vs", "etc", "eg", "ie",
    "approx", "est", "dept", "univ", "vol", "ch", "pp", "fig", "no", "al",
    "inc", "ltd", "co", "corp", "ave", "blvd", "min", "max",
]);
/**
 * Dotted abbreviations ("U.S.", "a.m.", "Ph.D.", "B.B.C.") are not in the
 * list above because their letters do not spell a word. Each dot-separated
 * group is one or two letters, which keeps filenames and domains
 * ("report.txt", "bit.ly") out.
 */
function isDottedAbbreviation(word) {
    return /^(?:\p{L}{1,2}\.)+\p{L}{1,2}\.?$/u.test(word);
}
function isAbbreviationWord(word) {
    const normalised = word.toLowerCase().replace(/\./gu, "");
    if (normalised.length > 0 && SENTENCE_ABBREVIATIONS.has(normalised))
        return true;
    return isDottedAbbreviation(word);
}
/** The word immediately before a full stop, including any internal dots. */
function wordEndingAt(text, dotIndex) {
    let start = dotIndex;
    while (start > 0 && /[\p{L}.]/u.test(text[start - 1]))
        start -= 1;
    return text.slice(start, dotIndex);
}
/**
 * Merge spans the terminator scan split inside a dotted abbreviation.
 *
 * "The meeting is at 9 a.m. tomorrow." was parsed as three sentences
 * ("The meeting is at 9 a.", "m.", "tomorrow."), which made the tail look
 * like a missing-verb fragment and skewed sentence statistics. A full stop
 * with no space after it is inside a token, never a sentence end; a full stop
 * after a dotted abbreviation is not a boundary either. Single-word
 * abbreviations ("Mr.", "etc.") keep their existing split so a sentence that
 * genuinely ends with "Inc." is not merged into the next one.
 */
function mergeAbbreviationSpans(text, spans) {
    const merged = [];
    for (const span of spans) {
        const previous = merged[merged.length - 1];
        if (previous && shouldMergeAbbreviationSpan(text, previous, span)) {
            const start = previous.start;
            const end = span.end;
            merged[merged.length - 1] = {
                text: text.slice(start, end),
                start,
                end,
                tokens: [...previous.tokens, ...span.tokens],
            };
            continue;
        }
        merged.push(span);
    }
    return merged;
}
function shouldMergeAbbreviationSpan(text, left, right) {
    const trimmed = left.text.trimEnd();
    if (!trimmed.endsWith("."))
        return false;
    // No whitespace after the full stop: the scan split a dotted token such as
    // "U.S." into "U." and "S.".
    if (left.end === right.start)
        return true;
    const dotIndex = left.start + trimmed.length - 1;
    return isDottedAbbreviation(wordEndingAt(text, dotIndex));
}
function sentenceSpans(text, allTokens) {
    const spans = [];
    const tokens = allTokens ?? tokensIn(text);
    let tokenIndex = 0;
    // A sentence is a run of text ending in .!?…, and the terminator must be
    // followed by whitespace or the end of the document. The body cannot contain
    // a terminator or a newline and is capped at 400 characters, so a sentence
    // whose terminator is more than 400 characters away falls through to the
    // tail span below and ordinary prose is unaffected.
    //
    // The scan below finds each terminator run once and walks backwards to the
    // start of its body. The previous lazy pattern tried a match at every start
    // position in a terminator-less run (minified code, a long URL or base64
    // blob), which was O(run length × 400) — ~380ms on a 20,000-word draft with
    // no sentence breaks. Walking the terminators is linear in the text length.
    const addSpan = (start, end) => {
        const value = text.slice(start, end);
        if (!value.trim())
            return;
        while (tokenIndex < tokens.length && tokens[tokenIndex].end <= start)
            tokenIndex += 1;
        const sentenceTokens = [];
        while (tokenIndex < tokens.length && tokens[tokenIndex].start < end) {
            sentenceTokens.push(tokens[tokenIndex]);
            tokenIndex += 1;
        }
        spans.push({ text: value, start, end, tokens: sentenceTokens });
    };
    let consumedTo = 0;
    let previousEnd = 0;
    for (const match of text.matchAll(/[.!?…]+(?=\s|$)/gu)) {
        const terminatorStart = match.index ?? 0;
        const terminatorEnd = terminatorStart + match[0].length;
        if (terminatorStart < previousEnd)
            continue;
        // The body cannot cross a terminator or a newline, so the earliest start
        // is just after the last one before this terminator.
        let segmentStart = terminatorStart;
        while (segmentStart > 0 && !/[.!?…\n]/u.test(text[segmentStart - 1]))
            segmentStart -= 1;
        let start = Math.max(segmentStart, terminatorStart - 400, previousEnd);
        while (start < terminatorStart && /\s/u.test(text[start]))
            start += 1;
        if (start > terminatorStart) {
            previousEnd = terminatorEnd;
            continue;
        }
        const end = terminatorEnd;
        // Text between two matched runs (a line without a full stop, a bullet, a
        // heading, a URL whose terminator is more than 400 chars away) is not
        // matched at all. Adding only the matched runs let those words fall
        // through the gap: a document like "A. B\nC. D" lost "B" from its sentence
        // spans entirely, so sentence-level stats counted 3 of 4 words. Treat
        // each gap as its own sentence so every token appears in exactly one span.
        if (start > consumedTo) {
            // A 400-char-capped match can begin mid-word, leaving the head of a long
            // sentence in the gap. When a token straddles the boundary, the gap and
            // the match are one sentence, so extend the match back to the gap start.
            let boundary = tokenIndex;
            while (boundary < tokens.length && tokens[boundary].end <= start)
                boundary += 1;
            const straddles = boundary < tokens.length && tokens[boundary].start < start;
            if (straddles) {
                addSpan(consumedTo, end);
            }
            else {
                addSpan(consumedTo, start);
                addSpan(start, end);
            }
        }
        else {
            addSpan(start, end);
        }
        consumedTo = end;
        previousEnd = end;
    }
    // Whatever follows the last terminator is a sentence in its own right.
    const tailStart = text.slice(consumedTo).search(/\S/u);
    if (tailStart >= 0) {
        const start = consumedTo + tailStart;
        addSpan(start, text.length);
    }
    return mergeAbbreviationSpans(text, spans);
}
function parseDocument(text) {
    const tokens = tokensIn(text);
    const sentences = sentenceSpans(text, tokens);
    const paragraphs = [];
    let cursor = 0;
    let tokenCursor = 0;
    for (const paragraph of text.split(/\n\s*\n/gu)) {
        const start = text.indexOf(paragraph, cursor);
        cursor = Math.max(cursor, start + paragraph.length);
        if (!paragraph.trim() || start < 0)
            continue;
        const end = start + paragraph.length;
        while (tokenCursor < tokens.length && tokens[tokenCursor].end <= start)
            tokenCursor += 1;
        const paragraphTokens = [];
        while (tokenCursor < tokens.length && tokens[tokenCursor].end <= end) {
            paragraphTokens.push(tokens[tokenCursor]);
            tokenCursor += 1;
        }
        paragraphs.push({ text: paragraph, start, end, tokens: paragraphTokens });
    }
    const frequencies = new Map();
    for (const token of tokens)
        frequencies.set(token.lower, (frequencies.get(token.lower) ?? 0) + 1);
    return {
        text,
        tokens,
        sentences,
        paragraphs,
        frequencies,
        sentenceLengths: sentences.map((sentence) => sentence.tokens.length),
        paragraphLengths: paragraphs.map((paragraph) => paragraph.tokens.length),
    };
}
const analyzeDocument = parseDocument;
function shouldIgnore(ruleId, original, preferences) {
    const lower = original.trim().toLocaleLowerCase();
    return preferences.ignoredRuleIds.includes(ruleId) || preferences.ignoredWords.some((word) => word.toLocaleLowerCase() === lower) || preferences.personalDictionary.some((word) => word.toLocaleLowerCase() === lower) || preferences.names?.some((word) => word.toLocaleLowerCase() === lower);
}
function makeIssue(ruleId, start, end, original, replacement, category, severity, title, explanation, confidence, preferences) {
    if (!original || end <= start || shouldIgnore(ruleId, original, preferences))
        return null;
    return {
        id: createIssueId(ruleId, start, end, original),
        ruleId,
        start,
        end,
        original,
        replacement,
        category,
        severity,
        confidence: Math.max(0, Math.min(1, confidence)),
        title,
        explanation,
        source: "local",
    };
}
function pushIssue(target, value) {
    if (value)
        target.push(value);
}
const CODE_FENCE = /^(?:`{3,}|~{3,})/mu;
const INLINE_CODE = /`[^`\n]+`/gu;
const URL_PATTERN = /\bhttps?:\/\/[^\s>)\]]+/gu;
/** Spans the prose rules must not touch: code and literal URLs. */
function findProtectedSpans(text) {
    const spans = [];
    const lines = text.split("\n");
    let offset = 0;
    let fenceStart = null;
    let fenceMarker = "";
    for (const line of lines) {
        const fence = line.match(CODE_FENCE);
        if (fence) {
            const marker = fence[0][0] === "`" ? "`" : "~";
            if (fenceStart === null) {
                fenceStart = offset;
                fenceMarker = marker;
            }
            else if (marker === fenceMarker) {
                spans.push({ start: fenceStart, end: offset + line.length, kind: "code-fence" });
                fenceStart = null;
            }
        }
        offset += line.length + 1;
    }
    if (fenceStart !== null)
        spans.push({ start: fenceStart, end: text.length, kind: "code-fence" });
    for (const match of text.matchAll(INLINE_CODE)) {
        const start = match.index ?? 0;
        spans.push({ start, end: start + match[0].length, kind: "inline-code" });
    }
    for (const match of text.matchAll(URL_PATTERN)) {
        const start = match.index ?? 0;
        spans.push({ start, end: start + match[0].length, kind: "url" });
    }
    // Overlaps are possible (an inline code span inside a URL is nonsense but
    // cheap to merge), so collapse them into a minimal set.
    spans.sort((left, right) => left.start - right.start);
    const merged = [];
    for (const span of spans) {
        const last = merged[merged.length - 1];
        if (last && span.start <= last.end) {
            last.end = Math.max(last.end, span.end);
        }
        else {
            merged.push({ ...span });
        }
    }
    return merged;
}
function isInsideProtectedSpan(spans, start, end) {
    return spans.some((span) => start < span.end && end > span.start);
}
/**
 * True when a position sits inside a list item or blockquote line. Those are
 * structured content: a three-word bullet is a fragment only in the
 * grammatical sense, not something to nag about.
 */
function isStructuredLineStart(text, position) {
    const lineStart = text.lastIndexOf("\n", Math.max(0, position - 1)) + 1;
    return /^\s*(?:[-*+]|\d+[.)]|>)\s/u.test(text.slice(lineStart, lineStart + 12));
}
// Common English words, plurals, and technical vocabulary that the compact lexicon
// missed. Each entry prevents a false positive from the fuzzy spelling suggester.
const SPELLING_FREQUENCY = [...new Set([...SPELLING_CORE, ...SPELLING_UNICODE, ...SPELLING_COMMON, ...SPELLING_COMMON_EXTRA, ...SPELLING_COMMON_GAP, ...SPELLING_EXTENDED])];
const SPELLING_WORDS = new Set(SPELLING_FREQUENCY);
const SPELLING_RANK = new Map(SPELLING_FREQUENCY.map((word, index) => [word.toLocaleLowerCase(), index]));
const SPELLING_INDEX = new Map();
SPELLING_FREQUENCY.forEach((word) => {
    const normalized = word.toLocaleLowerCase();
    const bucket = SPELLING_INDEX.get(normalized.length) ?? [];
    bucket.push(normalized);
    SPELLING_INDEX.set(normalized.length, bucket);
});
const SPELLING_CACHE = new Map();
function contextualDialectReplacement(tokens, index, preferences) {
    const word = tokens[index]?.lower;
    if (!word || !CONTEXTUAL_DIALECT_WORDS.has(word))
        return undefined;
    const before = tokens.slice(Math.max(0, index - 3), index).map((token) => token.lower);
    const after = tokens.slice(index + 1, index + 3).map((token) => token.lower);
    const immediateBefore = before.at(-1);
    const nearby = new Set([...before, ...after]);
    const verbUse = Boolean(immediateBefore && DIALECT_VERB_CONTEXT.has(immediateBefore));
    const nounUse = Boolean(immediateBefore && DIALECT_NOUN_CONTEXT.has(immediateBefore))
        || before.some((value) => DIALECT_NOUN_CONTEXT.has(value));
    if (word === "license" && preferences.dialect === "en-GB") {
        if (verbUse)
            return undefined;
        return nounUse ? "licence" : undefined;
    }
    if (word === "licence" && preferences.dialect === "en-US") {
        return verbUse || nounUse ? "license" : undefined;
    }
    if (word === "practice" && preferences.dialect === "en-GB") {
        return verbUse ? "practise" : undefined;
    }
    if (word === "practise" && preferences.dialect === "en-US") {
        return verbUse || nounUse ? "practice" : undefined;
    }
    if (word === "program" && preferences.dialect === "en-GB") {
        if (nearby.has("software") || [...nearby].some((value) => PROGRAMME_COMPUTING_CONTEXT.has(value)))
            return undefined;
        return [...nearby].some((value) => PROGRAMME_NON_COMPUTING_CONTEXT.has(value)) || nounUse ? "programme" : undefined;
    }
    if (word === "programme" && preferences.dialect === "en-US") {
        return [...nearby].some((value) => PROGRAMME_NON_COMPUTING_CONTEXT.has(value) || PROGRAMME_COMPUTING_CONTEXT.has(value)) || nounUse ? "program" : undefined;
    }
    // "metre" is never the device, so in US English it is always the unit and
    // always becomes "meter". The other direction needs proof of a measurement:
    // a numeral or square/cubic immediately before it. Anything else — "a
    // meter", "parking meter" — may be the device, which is "meter" in
    // British English too, so it is left alone.
    if ((word === "metre" || word === "metres") && preferences.dialect === "en-US") {
        return word === "metre" ? "meter" : "meters";
    }
    if ((word === "meter" || word === "meters") && preferences.dialect === "en-GB") {
        const measured = Boolean(immediateBefore && (/^[\p{N}]/u.test(immediateBefore) || METER_UNIT_CONTEXT.has(immediateBefore)));
        if (!measured)
            return undefined;
        return word === "meter" ? "metre" : "metres";
    }
    return undefined;
}
function boundedEditDistance(left, right, limit = 2) {
    if (Math.abs(left.length - right.length) > limit)
        return limit + 1;
    let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
    let previousPrevious = null;
    for (let row = 1; row <= left.length; row += 1) {
        const current = [row];
        let rowMinimum = current[0];
        for (let column = 1; column <= right.length; column += 1) {
            const cost = left[row - 1] === right[column - 1] ? 0 : 1;
            const value = Math.min(current[column - 1] + 1, previous[column] + 1, previous[column - 1] + cost, previousPrevious && row > 1 && column > 1 && left[row - 1] === right[column - 2] && left[row - 2] === right[column - 1]
                ? previousPrevious[column - 2] + 1
                : limit + 1);
            current[column] = value;
            rowMinimum = Math.min(rowMinimum, value);
        }
        if (rowMinimum > limit)
            return limit + 1;
        previousPrevious = previous;
        previous = current;
    }
    return previous[right.length];
}
function createSpellingContext(preferences) {
    const personal = preferences.personalDictionary?.length
        ? new Set(preferences.personalDictionary.map((value) => value.toLocaleLowerCase().normalize("NFC")))
        : null;
    const names = preferences.names?.length
        ? new Set(preferences.names.map((value) => value.toLocaleLowerCase().normalize("NFC")))
        : null;
    return { preferences, personal, names, known: new Map() };
}
function dictionaryHas(lower, context) {
    if (SPELLING_WORDS.has(lower))
        return true;
    if (context.personal?.has(lower))
        return true;
    if (context.names?.has(lower))
        return true;
    return false;
}
// English derivational/inflectional suffixes. Stripping these lets the lexicon
// recognise a whole word family (retain -> retention, balance -> balancer) instead
// of treating the derived form as a misspelling of something else entirely.
const DERIVATIONAL_SUFFIXES = [
    "ational", "ization", "isation", "iveness", "fulness", "ousness",
    "ation", "ition", "ution", "ision", "usion", "ension",
    "ement", "ments", "ment", "ness", "ities", "ity", "ances", "ance", "ences", "ence",
    "ions", "ion", "ings", "ing", "ers", "er", "est", "ies", "ied", "ive", "able", "ible",
    "ally", "ily", "ly", "ors", "or", "es", "ed", "s",
];
// A stripped stem is usually a real English root, but some inflections drop a
// silent "e" ("place" -> "plac", "move" -> "mov"). Restore it so a real word
// family resolves to its root.
//
// The silent "e" is only restored after a consonant that cannot end an English
// syllable, plus a bare final "c" (where the "e" is what keeps it soft). Adding
// it unconditionally is what let "moved" reach "move" and "measured" reach
// "measure", and it also let "message" reach "mesage" and so match "receeve",
// silently suppressing a real typo.
function hasKnownInflectionRoot(lower, context) {
    if (lower.endsWith("ies")) {
        const root = lower.slice(0, -3) + "y";
        if (root.length >= 3 && dictionaryHas(root, context))
            return true;
    }
    if (lower.endsWith("ves")) {
        const stem = lower.slice(0, -3);
        if (stem.length >= 2 && dictionaryHas(stem + "f", context))
            return true;
        if (stem.length >= 1 && dictionaryHas(stem + "fe", context))
            return true;
    }
    for (const suffix of DERIVATIONAL_SUFFIXES) {
        if (!lower.endsWith(suffix) || lower.length - suffix.length < 3)
            continue;
        const stem = lower.slice(0, -suffix.length);
        if (dictionaryHas(stem, context))
            return true;
        if (/c$|[bdfglmnprstvz]$/u.test(stem) && dictionaryHas(stem + "e", context))
            return true;
        if (/(.)\1$/u.test(stem)) {
            const single = stem.slice(0, -1);
            if (single.length >= 3 && dictionaryHas(single, context))
                return true;
        }
        if (stem.endsWith("i")) {
            const y = stem.slice(0, -1) + "y";
            if (y.length >= 3 && dictionaryHas(y, context))
                return true;
        }
    }
    return false;
}
function isKnownSpelling(lower, context) {
    const asciiContraction = lower.includes("’") ? lower.replaceAll("’", "'") : lower;
    if (dictionaryHas(lower, context) || CONTRACTIONS.has(asciiContraction))
        return true;
    if (lower.includes("'") || lower.includes("’") || lower.includes("-")) {
        const possessive = lower.match(/^(.+?)(?:['’]s|s['’])$/u);
        if (possessive?.[1] && dictionaryHas(possessive[1], context))
            return true;
        const parts = lower.split(/[’'-]/u).filter(Boolean);
        if (parts.length > 1 && parts.every((part) => part === "s" || dictionaryHas(part, context)))
            return true;
    }
    return hasKnownInflectionRoot(lower, context);
}
function keyboardPenalty(left, right) {
    let penalty = Math.abs(left.length - right.length);
    const shared = Math.min(left.length, right.length);
    for (let index = 0; index < shared; index += 1) {
        if (left[index] === right[index])
            continue;
        if (!KEYBOARD_NEIGHBOURS[left[index]]?.includes(right[index] ?? ""))
            penalty += 1;
    }
    return penalty;
}
function dialectPenalty(word, preferences) {
    for (const variants of Object.values(DIALECT_VARIANTS)) {
        if (word === variants[preferences.dialect])
            return 0;
        if (word === variants[preferences.dialect === "en-GB" ? "en-US" : "en-GB"])
            return 1;
    }
    return 0;
}
/**
 * True when `word` and `candidate` differ by a shape that is almost always a
 * typing mistake rather than a different word: an adjacent transposition, a
 * doubled letter, or a single inserted/deleted character.
 *
 * A plain single substitution is deliberately NOT accepted. "expected"/"respected",
 * "recording"/"according", and "observed"/"served" are all one edit apart, but
 * both words in each pair is correct English, so substituting them is always a
 * false positive. Real single-substitution typos ("seperate"/"separate",
 * "recieve"/"receive") are already covered by the explicit TYPO_FIXES table.
 */
function hasTypoShape(word, candidate) {
    if (!candidate || word === candidate)
        return false;
    const distance = boundedEditDistance(word, candidate, 2);
    if (distance > 2)
        return false;
    if (word.length === candidate.length) {
        // Only an adjacent transposition qualifies at equal length.
        const differences = [];
        for (let index = 0; index < word.length; index += 1) {
            if (word[index] !== candidate[index])
                differences.push(index);
        }
        if (differences.length !== 2 || differences[1] - differences[0] !== 1)
            return false;
        return word[differences[0]] === candidate[differences[1]]
            && word[differences[1]] === candidate[differences[0]];
    }
    // A single insertion or deletion. The surplus letter has to look like a slip
    // rather than a different word: dropping the first or last letter of a real
    // word is usually just a different word ("terror"/"error", "alive"/"live"),
    // so a plain edge deletion is rejected outright.
    if (Math.abs(word.length - candidate.length) === 1) {
        const shorter = word.length < candidate.length ? word : candidate;
        const longer = word.length < candidate.length ? candidate : word;
        if (longer.length < 4)
            return false;
        // A repeated letter is only a typo when the SURPLUS letter is the repeat, so
        // "letter" -> "leter" qualifies while "terror" -> "error" does not: there the
        // repeated "r" is not the letter that was removed.
        for (let index = 0; index < longer.length; index += 1) {
            if (longer.slice(0, index) + longer.slice(index + 1) !== shorter)
                continue;
            if (index > 0 && longer[index] === longer[index - 1])
                return true;
            if (index < longer.length - 1 && longer[index] === longer[index + 1])
                return true;
        }
        return false;
    }
    return false;
}
function suggestSpellingWithContext(word, lower, context) {
    const typo = TYPO_FIXES[lower];
    if (typo)
        return typo.toLocaleLowerCase() === lower ? null : typo;
    if (/^[A-Z][\p{L}'’-]+$/u.test(word) || /^[A-Z]{2,}[\w-]*$/u.test(word))
        return null;
    const known = context.known.get(lower);
    if (known !== undefined) {
        if (known)
            return null;
    }
    else {
        const isKnown = isKnownSpelling(lower, context);
        context.known.set(lower, isKnown);
        if (isKnown)
            return null;
    }
    const key = context.preferences.dialect + ":" + lower;
    if (SPELLING_CACHE.has(key))
        return SPELLING_CACHE.get(key) ?? null;
    if (lower.length < 3)
        return null;
    const maxDistance = lower.length >= 8 ? 2 : 1;
    const hasUnicode = /[^\p{ASCII}]/u.test(lower);
    let best = null;
    for (let length = Math.max(1, lower.length - maxDistance); length <= lower.length + maxDistance; length += 1) {
        for (const candidate of SPELLING_INDEX.get(length) ?? []) {
            if (candidate === lower || (hasUnicode && !/[^\p{ASCII}]/u.test(candidate)))
                continue;
            const distance = boundedEditDistance(lower, candidate, maxDistance);
            if (distance > maxDistance)
                continue;
            if (!hasTypoShape(lower, candidate))
                continue;
            const candidateScore = { word: candidate, distance, keyboard: keyboardPenalty(lower, candidate), dialect: dialectPenalty(candidate, context.preferences), rank: SPELLING_RANK.get(candidate) ?? Number.MAX_SAFE_INTEGER };
            if (!best
                || candidateScore.distance < best.distance
                || (candidateScore.distance === best.distance && candidateScore.keyboard < best.keyboard)
                || (candidateScore.distance === best.distance && candidateScore.keyboard === best.keyboard && candidateScore.dialect < best.dialect)
                || (candidateScore.distance === best.distance && candidateScore.keyboard === best.keyboard && candidateScore.dialect === best.dialect && candidateScore.rank < best.rank))
                best = candidateScore;
        }
    }
    const result = best?.word ?? null;
    SPELLING_CACHE.set(key, result);
    if (SPELLING_CACHE.size > 512)
        SPELLING_CACHE.delete(SPELLING_CACHE.keys().next().value);
    return result;
}
function suggestSpelling(word, preferences = {}) {
    const merged = mergePreferences(preferences);
    const lower = word.toLocaleLowerCase().normalize("NFC");
    return suggestSpellingWithContext(word, lower, createSpellingContext(merged));
}
/**
 * Lowercased lookup for DIALECT_VARIANTS, keyed by either spelling.
 *
 * The lookup this replaces ran per token: 26 Object.entries allocations and up
 * to 52 toLocaleLowerCase calls, for every word in the document. On a 180k-word
 * draft that was ~1.4s of a 2.6s spelling pass.
 */
const DIALECT_LOOKUP = new Map();
for (const [base, variants] of Object.entries(DIALECT_VARIANTS)) {
    for (const spelling of [variants["en-GB"], variants["en-US"]]) {
        const key = spelling.toLocaleLowerCase();
        if (!DIALECT_LOOKUP.has(key))
            DIALECT_LOOKUP.set(key, [base, variants]);
    }
}
function findSpelling(text, preferences, document = parseDocument(text)) {
    const issues = [];
    // A draft written entirely without letter case has abandoned apostrophes
    // along with capitals (see REGISTER_CONTRACTIONS): suggesting one back is
    // register noise. Genuine misspellings are still corrected.
    const uncased = isUncasedDraft(text);
    const merged = mergePreferences(preferences);
    const context = createSpellingContext(merged);
    for (const [tokenIndex, token] of document.tokens.entries()) {
        // Skipped outright rather than just demoted from the typo table, because
        // suggestSpelling consults TYPO_FIXES itself and would re-suggest the
        // same apostrophe through the fuzzy path.
        if (uncased && REGISTER_CONTRACTIONS.has(token.lower))
            continue;
        const typo = TYPO_FIXES[token.lower];
        const contextualReplacement = contextualDialectReplacement(document.tokens, tokenIndex, merged);
        const dialect = !CONTEXTUAL_DIALECT_WORDS.has(token.lower)
            ? DIALECT_LOOKUP.get(token.lower)
            : undefined;
        const dialectReplacement = contextualReplacement ?? (dialect && token.lower !== dialect[1][merged.dialect].toLocaleLowerCase()
            ? dialect[1][merged.dialect]
            : undefined);
        const lexicalReplacement = !dialectReplacement && !typo ? suggestSpellingWithContext(token.value, token.lower.normalize("NFC"), context) : undefined;
        const replacement = dialectReplacement ?? typo ?? lexicalReplacement;
        if (!replacement || replacement.toLocaleLowerCase() === token.lower)
            continue;
        pushIssue(issues, makeIssue(dialectReplacement ? "dialect-spelling" : typo ? "spelling-common-typo" : "spelling-lexicon", token.start, token.end, token.value, preserveCase(token.value, replacement), "spelling", dialectReplacement ? "low" : typo ? "high" : "medium", dialectReplacement ? `Use ${preferences.dialect === "en-GB" ? "British" : "US"} spelling` : `Spelling: ${preserveCase(token.value, replacement)}`, dialectReplacement
            ? `Your style profile uses ${preferences.dialect === "en-GB" ? "British" : "US"} English. Keep the dialect consistent across the document.`
            : `“${token.value}” is a common spelling slip. The suggested replacement is “${preserveCase(token.value, replacement)}”.`, dialectReplacement ? 0.86 : typo ? 0.99 : 0.88, preferences));
    }
    return issues;
}
/**
 * End- and start-anchored context regexes only need the words adjacent to a
 * match. Slicing the whole draft for every finding made long documents
 * quadratic in the number of findings: 700 findings in a 20k-word draft meant
 * tens of megabytes of prefix copies per pass. A bounded window keeps the
 * same answers for these local patterns.
 *
 * Merge note: the remote side reverted these to whole-draft `text.slice(0, p)`
 * calls at eight sites. The bounded helpers are kept here — same answers for
 * the local patterns, without the per-finding O(N) prefix copies.
 */
const CONTEXT_WINDOW_CHARS = 160;
function contextBefore(text, position) {
    return text.slice(Math.max(0, position - CONTEXT_WINDOW_CHARS), position);
}
function contextAfter(text, position) {
    return text.slice(position, position + CONTEXT_WINDOW_CHARS);
}
// Shared with the structure rules: a short sentence whose only verb is an
// irregular past form ("Jane went home.") is complete, not a fragment.
const IRREGULAR_PAST_VERBS = new Set([
    "left", "went", "came", "saw", "took", "made", "got", "knew", "thought",
    "felt", "became", "brought", "began", "kept", "held", "wrote", "stood",
    "heard", "meant", "paid", "met", "ran", "sat", "spoke", "drove", "broke",
    "chose", "wore", "tore", "fell", "forgot", "gave", "hid", "rode", "rang",
    "rose", "sank", "sang", "shook", "shot", "slept", "slid", "stole", "stuck",
    "struck", "swore", "swept", "swung", "threw", "woke", "won", "lost",
    "sold", "sent", "spent", "built", "lent", "said",
    // Irregular past forms missing from the list above flagged complete short
    // sentences such as "She found it.", "He told me." and "She understood."
    // as possible fragments.
    "found", "told", "understood", "withstood", "withdrew", "grew", "drew",
    "flew", "blew", "ate", "drank", "swam", "shrank", "sprang", "stank",
    "froze", "bore", "wove", "bit", "laid", "dug", "hung", "clung", "flung",
    "stung", "wrung", "strung", "sprung", "lit", "dealt", "dreamt", "learnt",
    "burnt", "bent", "crept", "wept", "leapt", "shone", "smelt", "spelt",
    "spilt", "spoilt", "dwelt", "knelt", "trod", "strode", "slit", "lay",
    // Present and past share a form; without them "She put it." and "He cut
    // it." were reported as missing verbs.
    "put", "cut", "set", "let", "hit", "shut", "hurt", "read", "spread",
    "split", "burst", "cast", "thrust", "bet", "quit", "cost", "rid",
]);
const NO_MATCHES = [];
function findConfusedWords(text, preferences) {
    const issues = [];
    const patterns = [
        [/\b(your)\s+(welcome|going|right|sure)\b/giu, "you're", "grammar-confused-your", "Your is possessive; you’re means you are."],
        // Temporal and additive adverbs almost never sit between a possessive and
        // its noun ("your still able" is always "you're still able"), while
        // intensifiers routinely do ("your very first attempt", "your quite nice
        // garden"), so only the former are checked. "own" is excluded because
        // "your very own" is never in the list and "your own" is possessive.
        [/\b(your)\s+(still|always|never|already|also)\s+(?!own\b)[\p{L}]+/giu, "you're", "grammar-confused-your", "Your is possessive; you’re means you are."],
        // A possessive can never precede "the": determiners do not stack, so
        // "your the best" and "its the last thing" are always the contraction.
        [/\b(your)\s+the\b/giu, "you're", "grammar-confused-your", "Your is possessive; you’re means you are."],
        [/\b(its)\s+(a|an|the|not|been|going)\b/giu, "it's", "grammar-confused-its", "It’s means it is; its shows possession."],
        [/\b(its)\s+(?:almost|nearly|just|really|quite|very|so|pretty|already|finally|always|never|probably|definitely|simply|literally)\s+[\p{L}]+(?=\s+(?:to\b|and\b|but\b|or\b|because\b|though\b|although\b|so\b|then\b))/giu, "it's", "grammar-confused-its", "It’s means it is; its shows possession."],
        [/\b(its)\s+(ready|done|over|finished|fine|great|obvious|clear|unclear|impossible)(?=\s+(?:to\b|and\b|but\b|or\b|because\b)|[.,!?;:]|$)/giu, "it's", "grammar-confused-its", "It’s means it is; its shows possession."],
        // Your/its followed by a bare confusion adjective at the end of the
        // sentence ("Hope your well", "I think its late"). The clause-final
        // position is the whole test: a possessive needs its noun ("your well
        // water", "your late arrival"), so with no noun coming the contraction
        // dominates. Adjectives already covered above (welcome/going/right/sure
        // for your; ready/done/over/… for its) are excluded to avoid flagging
        // the same span twice. Guards: "for your own good" (benefit, not
        // confusion) via for/of, and locative water-wells ("down your well")
        // via the preposition before your.
        [/(?<!\b(?:for|of|down|near|behind|at|to|into|from|by|around|over|under|inside|outside|upon|within|without|toward|towards|off|onto|past)\s)\b(your)\s+(well|wrong|ready|late|early|sick|tired|busy|correct|alright|okay|ok|free|great)(?=\s*[.!?…]|$)/giu, "you're", "grammar-confused-your", "Your is possessive; you’re means you are."],
        [/(?<!\b(?:for|of|down|near|behind|at|to|into|from|by|around|over|under|inside|outside|upon|within|without|toward|towards|off|onto|past)\s)\b(its)\s+(well|wrong|late|early|sick|tired|busy|correct|alright|okay|ok|free)(?=\s*[.!?…]|$)/giu, "it's", "grammar-confused-its", "It’s means it is; its shows possession."],
        [/\b(their)\s+(is|are|was|were|has|have|a|an|not)\b/giu, "there", "grammar-confused-their", "There points to a place or introduces a statement."],
        [/\b(there)\s+(own|idea|ideas|team|house|car|name|responsibility)\b/giu, "their", "grammar-confused-there", "Their shows possession; there points to a place or introduces a statement."],
        [/\b(better|worse|more|less|rather|different)\s+(then)\b/giu, "than", "grammar-confused-than", "Than compares; then describes time or sequence.", 2],
        // A modal verb is never followed by the preposition "of" ("should of
        // called" is "should have called" misheard). The lookbehind keeps the
        // noun reading: in "a must of modern life", must is the thing itself.
        [/(?<!\b(?:a|the|this|that)\s)\b(could|should|would|might|must)\s+(of)\b/giu, "have", "grammar-confused-of", "After a modal verb the word is “have” (“should have called”), not “of”.", 2],
        [/\b(an?|the|this|that)\s+(affect)\b/giu, "effect", "grammar-confused-affect", "Effect is usually the noun for a result; affect is usually the verb.", 2],
        [/\b(to|will|can|may|might|could|does|did)\s+(effect)\b/giu, "affect", "grammar-confused-effect", "Affect is usually the verb meaning to influence; effect is usually the noun.", 2],
        [/\b(to)\s+(much|many|late|long|loud|quiet|far|quickly)\b/giu, "too", "grammar-confused-too", "Too means excessively or also; to usually introduces a destination or verb.", 1],
        [/\b(too)\s+(the|a|an|my|your|our|their)\b/giu, "to", "grammar-confused-to", "To usually introduces a destination or verb; too means excessively or also.", 1],
        [/\b(to)\s+(advice)\b/giu, "advise", "grammar-confused-advice", "Advise is the verb; advice is the noun.", 1],
        [/\b(some|good|useful|professional|sound|bad|wise|best|practical|helpful|excellent|terrible|free|much|any|no|medical|legal|financial|expert|a|an|the|this|that)\s+(advise)\b/giu, "advice", "grammar-confused-advise", "Advice is the noun; advise is the verb.", 2],
        [/\b(to|will|can|may|might|could)\s+(loose)\b/giu, "lose", "grammar-confused-loose", "Lose means misplace or fail to win; loose means not tight.", 2],
        // "ought of" is the same mishearing as "should of": the infinitive
        // marker is "to".
        [/\b(ought)\s+(of)\b/giu, "to", "grammar-confused-of", "After “ought” the word is “to” (“ought to go”), not “of”.", 2],
        // "different than" with a determiner phrase takes "from" ("different
        // from the others"). Bare pronoun and clause followers ("different than
        // I expected") are left alone: the minimal swap would not be minimal.
        [/\bdifferent\s+(than)(?=\s+(?:the|a|an|that|those|these|my|your|his|her|its|our|their)\b)/giu, "from", "grammar-confused-different", "In formal writing use “different from” (“different from the others”), not “different than”.", 1],
        // "Who's car" is always "whose car": who is + noun never reads as
        // who is. The list is possessible nouns only, never verb-forms.
        [/\b(who's)\s+(car|cars|house|houses|home|name|names|idea|ideas|team|teams|fault|brother|sister|mother|father|wife|husband|son|daughter|friend|friends|turn|job|work|book|books|decision|decisions|choice|choices|office|desk|room|rooms|cat|dog|phone|phones|computer|computers|keys|wallet|bag|coat|shoes|responsibility|attitude|problem|problems)\b/giu, "whose", "grammar-confused-whose", "Whose shows possession; who’s means who is.", 1],
        // "Bare with me" is always "bear with me" (endure). The lookahead
        // pins the endure-readings; bare everywhere else (bare feet) is correct.
        [/\b(bare)\b(?=\s+(?:with\s+(?:me|us)|in\s+mind|witness|the\s+(?:cost|burden|weight|pain|load|brunt)))/giu, "bear", "grammar-confused-bare", "“Bear with me” and “bear in mind” use bear (endure); bare means uncovered.", 1],
        // Scholars pore over documents; cooks pour liquids. The object list
        // keeps the study-reading unambiguous.
        [/\b(pour)(?=\s+over\s+(?:the\s+)?(?:documents|books|records|files|data|details|manuscript|papers|evidence|accounts|reports|notes|ledgers)\b)/giu, "pore", "grammar-confused-pore", "Pore over writing means study it closely; pour is for liquids.", 1],
        [/\b(tow)\s+the\s+line\b/giu, "toe", "grammar-confused-toe", "“Toe the line” means conform; tow means pull.", 1],
        [/\b(free)\s+(reign)\b/giu, "rein", "grammar-confused-rein", "A free rein is permission to act; a reign is a monarch’s rule.", 2],
        // "reign in spending" is always "rein in": reign (rule) takes places
        // and periods (the reign in Spain), never budget nouns.
        [/\b(reign)\s+(in)\s+(spending|costs|cost|budgets?|deficits?|debt|inflation|prices|excesses|impulses|emotions|appetites)\b/giu, "rein", "grammar-confused-rein", "To rein in spending is to restrain it, like a horse’s reins.", 1],
        [/\b(peak|peek)\s+(my|your|his|her|its|our|their|the)\s+(interest|curiosity)\b/giu, "piqued", "grammar-confused-pique", "“Piqued my interest” (aroused) is the idiom; a peak is a summit.", 1],
        // "phase me in/out" schedules someone, so the in/out follower keeps
        // the legitimate phrasal verb. Without it, "didn't phase her" is faze.
        [/\b(phase)(?=\s+(?:me|him|her|them|us|you)\b(?!\s+(?:in|out)\b))/giu, "faze", "grammar-confused-faze", "“Didn’t faze her” (disturb) is the verb; phase is a stage.", 1],
        [/\b(phased)(?=\s+(?:me|him|her|them|us|you)\b(?!\s+(?:in|out)\b))/giu, "fazed", "grammar-confused-faze", "“Didn’t faze her” (disturb) is the verb; phase is a stage.", 1],
        [/\b(hone\s+in\s+on)\b/giu, "home in on", "grammar-confused-home", "“Home in on” (move towards) is the idiom; hone means sharpen.", 1],
        [/\b(deep[-\s]seeded)\b/giu, "deep-seated", "grammar-confused-seated", "“Deep-seated” (firmly established) is the idiom, not “deep-seeded”.", 1],
        [/\b(baited)(?=\s+breath\b)/giu, "bated", "grammar-confused-bated", "“Bated breath” (held breath) is the idiom; bait is for traps.", 1],
        [/\b(one\s+in\s+the\s+same)\b/giu, "one and the same", "grammar-confused-same", "The idiom is “one and the same”.", 1],
        [/\bfor\s+all\s+(intensive)\s+purposes\b/giu, "intents and", "grammar-confused-intents", "The idiom is “for all intents and purposes”.", 1],
        [/\b(extract)(?=\s+revenge\b)/giu, "exact", "grammar-confused-exact", "You exact revenge (demand it); extract means pull out.", 1],
        [/\b(wreck)(?=\s+havoc\b)/giu, "wreak", "grammar-confused-wreak", "You wreak havoc (cause it); wreck means destroy.", 1],
        [/\bof\s+(coarse)\b/giu, "course", "grammar-confused-coarse", "“Of course” is the phrase; coarse means rough.", 1],
        [/\bgolf\s+(coarse)\b/giu, "course", "grammar-confused-coarse", "A golf course is the ground played on; coarse means rough.", 1],
        [/\b(piece)(?=\s+of\s+mind\b)/giu, "peace", "grammar-confused-peace", "“Peace of mind” is calm; a piece is a part.", 1],
        [/\b(piece)(?=\s+and\s+quiet\b)/giu, "peace", "grammar-confused-peace", "“Peace and quiet” is calm; a piece is a part.", 1],
        [/\b(right)(?=\s+of\s+passage\b)/giu, "rite", "grammar-confused-rite", "A “rite of passage” is a ritual; right means correct.", 1],
        // "play a roll" is never the bread: the play/starring frame pins the
        // part-reading, while dinner and bakery rolls never match it.
        [/\b(play|played|playing|plays)\s+((?:a|an|the|his|her|their|our|my|your|key|major|leading|starring|crucial|central|big|small|important|vital|pivotal|supporting|cameo)\s+){1,2}(roll)\b/giu, "role", "grammar-confused-roll", "A role is a part played; a roll is bread or a turn.", 3],
        // "teaming up with" collaborates, so only a with-phrase naming a
        // multitude (tourists, problems) reads as teeming (full of).
        [/\b(teaming)(?=\s+with\s+(?:tourists?|visitors?|crowds?|fans?|people|problems?|errors?|mistakes?|issues?|cars?|bacteria|germs?|talent|options?|shoppers?|protesters?|wildlife|fish|birds?)\b)/giu, "teeming", "grammar-confused-teem", "“Teeming with” means full of; teaming up means collaborating.", 1],
        [/\b(weather)(?=\s+(?:you|he|she|it|we|they|I|or\s+not)\b)/giu, "whether", "grammar-confused-weather", "“Whether you like it” gives alternatives; weather is atmospheric.", 1],
        [/\b(sweet|chocolate)\s+(desert)\b/giu, "dessert", "grammar-confused-dessert", "Dessert is the sweet course; a desert is arid land.", 2],
        [/\b(new|different|fresh|another)\s+(angel)(?=\s+on\b)/giu, "angle", "grammar-confused-angle", "A new angle on a problem is a perspective; an angel is celestial.", 2],
        // "his medal collection" owns medals, so collection-words after medal
        // keep the award-reading and never match.
        [/\b(?:his|her|their|true)\s+(medal)\b(?!\s+(?:collection|collections|cabinet|cases?|ceremon(?:y|ies)|winners?|tables?|hopes?|tally|count|designs?)\b)/giu, "mettle", "grammar-confused-mettle", "Mettle is courage under test; a medal is an award.", 1],
        [/\b(?:won|win|wins|earn|earns|earned|deserve|deserves|deserved|awarded)\s+(?:a|another|the|his|her|their)?\s*(mettle)\b/giu, "medal", "grammar-confused-medal", "A medal is the award; mettle is courage.", 1],
        [/\b(meddle)\s+detector\b/giu, "metal", "grammar-confused-metal", "A metal detector finds metal; to meddle is to interfere.", 1],
        [/\bcourt\s+(marshal)\b/giu, "martial", "grammar-confused-martial", "A court martial is a military trial; a marshal enforces law.", 1],
        [/\b(too|very|so|quite|how)\s+(lose)\b/giu, "loose", "grammar-confused-loose", "Loose means not tight; lose means misplace or fail to win.", 2],
        // "cut loose" and "let loose" end the phrase or continue with
        // somewhere, never with these objects — so only these followers flip.
        [/\b(loose)(?=\s+(?:weight|games?|match(?:es)?|keys|phone|job|temper|count|track|faith|hope|money|pounds|out)\b)/giu, "lose", "grammar-confused-loose", "Lose means misplace or fail to win; loose means not tight.", 1],
        [/\b(a|one|deep|big|last|final|slow|shallow)\s+(breathe)\b/giu, "breath", "grammar-confused-breath", "Breath is the noun; breathe is the verb.", 2],
        [/\bto\s+(breath)\b(?!\s+(?:mints?|fresheners?|tests?|alysers?|alyzers?))/giu, "breathe", "grammar-confused-breath", "Breathe is the verb; breath is the noun.", 1],
        [/\b(a|an|the|this|that|clever|ingenious|new|electronic|useful|simple|literary)\s+(devise)\b/giu, "device", "grammar-confused-device", "A device is a gadget; devise is the verb (plan).", 2],
        [/\b(these|those)\s+(devise)\b/giu, "devices", "grammar-confused-device", "Devices are gadgets; devise is the verb (plan).", 2],
        // "a full complement of staff" is the complete crew; the praise
        // reading needs a pay/give verb, which takes the reverse fix.
        [/\b(full|complete)\s+(compliment)\s+of\b/giu, "complement", "grammar-confused-complement", "A full complement is the complete set; a compliment is praise.", 2],
        [/\b(paid|pay|pays|paying|gave|give|gives|giving|offered|deserve|deserves|deserved)\b\s+(?:(?:him|her|them|me|us|you)\s+)?(?:a\s+)?(complement)\b/giu, "compliment", "grammar-confused-compliment", "A compliment is praise; a complement completes something.", 1],
        [/\blet\s+me\s+(complement)\b/giu, "compliment", "grammar-confused-compliment", "A compliment is praise; a complement completes something.", 1],
        [/\b(discreet)\s+(components?|parts?|variables?|units?|steps?|stages?|trials?|categor(?:y|ies)|entities|values|signals?|packets?|intervals?|models|systems)\b/giu, "discrete", "grammar-confused-discrete", "Discrete means separate; discreet means tactful.", 1],
        [/\b(discrete)\s+(inquir(?:y|ies)|charm|meetings?|words?|envelopes?|packaging|locations?|affairs?|glances?|nods?)\b/giu, "discreet", "grammar-confused-discreet", "Discreet means tactful; discrete means separate.", 1],
        [/\b(seek|seeks|sought|seeking)\s+(council)\b/giu, "counsel", "grammar-confused-counsel", "Counsel is advice; a council is an assembly.", 2],
        [/\b(city|town|parish|county|district|borough|student|works)\s+(counsel)\b/giu, "council", "grammar-confused-council", "A council is an assembly; counsel is advice.", 2],
        [/\b(moral|ethical|guiding|basic|core|general|key|first|fundamental|underlying|religious)\s+(principal)\b/giu, "principle", "grammar-confused-principle", "A principle is a rule; a principal heads a school.", 2],
        [/\b(school|college)\s+(principle)\b/giu, "principal", "grammar-confused-principal", "The principal heads a school; a principle is a rule.", 2],
        [/\b(stationery)\s+(bikes?|bicycles?|vehicles?|trains?|buses?|traffic|engines?|cars?)\b/giu, "stationary", "grammar-confused-stationary", "Stationary means not moving; stationery is writing paper.", 1],
        [/\b(stationary)\s+(cupboards?|supplies|orders?)\b/giu, "stationery", "grammar-confused-stationery", "Stationery is writing paper; stationary means not moving.", 1],
        [/\b(construction|building|web|website|internet|camp|campsite|caravan|heritage)\s+(sight)\b/giu, "site", "grammar-confused-site", "A site is a location; a sight is something seen.", 2],
        [/\b(straight\s+jacket)\b/giu, "straitjacket", "grammar-confused-strait", "A straitjacket restrains; straight means not bent.", 1],
        [/\b(apart\s+of)\b/giu, "a part of", "grammar-apart-of", "“Apart from” means except; “a part of” means belonging to.", 1],
        // The adjective reading ("everyday life") never has a verb or
        // this/that/it before it, so only those shapes flip to two words.
        [/\b(go|goes|went|do|does|did|run|runs|ran|walk|walks|walked|eat|eats|ate|meet|meets|met|rain|rains|happen|happens|occur|occurs|arrive|arrives|work|works|play|plays|live|lives|lived|shop|shops|study|studies|drive|drives|train|trains|swim|swims)((?:\s+[\p{L}']+){0,2}?)\s+(everyday)(?!-)(?=\s*(?:$|[.,!?;:])|\s+(?:to|and|but|or|nor|for|before|after|while|when|because|if|with|on|in|at|from)\b(?!-))/giu, "every day", "grammar-everyday", "“Every day” (each day) is two words; everyday is an adjective (“everyday life”).", 3],
        [/\b(this|that|it)\s+(everyday)(?!-)(?=\s*(?:$|[.,!?;:])|\s+(?:to|and|but|or|nor|for|before|after|while|when|because|if|with|on|in|at|from)\b(?!-))/giu, "every day", "grammar-everyday", "“Every day” (each day) is two words; everyday is an adjective (“everyday life”).", 2],
        [/\b(irregardless)\b/giu, "regardless", "grammar-confused-regardless", "“Regardless” is the standard form.", 1],
        // The literal ability-reading ("if you could care less, try harder")
        // keeps the phrase; everywhere else it is the “couldn’t” idiom. Capture
        // that prefix instead of using variable-length lookbehind, which can
        // rescan a long whitespace run quadratically in V8.
        [/(?:\b(if|whether)\s+you\s+)?\b(could)\s+care\s+less\b/giu, "couldn't", "grammar-idiom-care-less", "The idiom is “couldn’t care less” (caring is impossible), not “could care less”.", 2],
    ];
    // A draft that never contains a pattern's anchor word cannot match it; skipping the
    // 75 full-text scans whose anchor is missing keeps the pass cheap on most drafts.
    const lowerText = text.toLocaleLowerCase();
    const hasTrigger = (trigger) => !trigger || trigger.split("|").some((word) => lowerText.includes(word));
    const triggers = ["your", "your", "your", "its", "its", "its", "your", "its", "their", "there", "then", "of", "affect", "effect", "to", "too", "advice", "advise", "loose", "ought", "different", "who's", "bare", "pour", "tow", "reign", "reign", "interest|curiosity", "phase", "phased", "hone", "seeded", "baited", "same", "intensive", "extract", "havoc", "coarse", "coarse", "piece", "piece", "right", "roll", "teaming", "weather", "desert", "angel", "medal", "mettle", "meddle", "marshal", "lose", "loose", "breathe", "breath", "devise", "devise", "compliment", "complement", "complement", "discreet", "discrete", "council", "counsel", "principal", "principle", "stationery", "stationary", "sight", "jacket", "apart", "everyday", "everyday", "irregardless", "care less"];
    // In a draft written entirely without letter case the writer has abandoned
    // apostrophes along with capitals, so suggesting one back ("its" ->
    // "it's", "your" -> "you're") is register noise: the same draft writes
    // "dont" and "i" without one. Letter-level confusions (their/there,
    // than/then) are still checked. See isUncasedDraft.
    const uncasedConfusion = isUncasedDraft(text);
    for (const [index, [pattern, replacement, ruleId, explanation, groupIndex = 1]] of patterns.entries()) {
        if (!hasTrigger(triggers[index] ?? ""))
            continue;
        if (uncasedConfusion && (ruleId === "grammar-confused-its" || ruleId === "grammar-confused-your"))
            continue;
        for (const match of text.matchAll(pattern)) {
            // The prefix capture marks the literal ability reading to leave alone.
            if (ruleId === "grammar-idiom-care-less" && match[1])
                continue;
            const start = (match.index ?? 0);
            const original = match[groupIndex] ?? "";
            const wordStart = start + (match[0]?.indexOf(original) ?? 0);
            pushIssue(issues, makeIssue(ruleId, wordStart, wordStart + original.length, original, preserveCase(original, replacement), "grammar", "medium", "Check the commonly confused word", explanation, 0.78, preferences));
        }
    }
    return issues;
}
const REFLEXIVE_SUBJECTIVE = {
    myself: "I", yourself: "you", himself: "he", herself: "she", itself: "it",
    ourselves: "we", yourselves: "you", themselves: "they", oneself: "one",
};
const REFLEXIVE_OBJECTIVE = {
    myself: "me", yourself: "you", himself: "him", herself: "her", itself: "it",
    ourselves: "us", yourselves: "you", themselves: "them", oneself: "one",
};
const REFLEXIVE_ALTERNATION = Object.keys(REFLEXIVE_SUBJECTIVE).join("|");
// Auxiliaries and modals put a following either/neither phrase in subject
// position ("will either himself or James attend" needs "he"). They are
// listed explicitly because VERB_HINTS mixes them with lexical verbs, and a
// lexical verb in the same slot governs an object instead ("invited both
// myself" needs "me").
const SUBJECT_SLOT_AUX = new Set([
    "am", "be", "is", "are", "was", "were", "been", "being",
    "have", "has", "had", "do", "does", "did",
    "will", "would", "can", "could", "shall", "should", "may", "might", "must",
]);
// Base-form transitive verbs that VERB_HINTS does not carry but that govern
// an object slot the same way a preposition does ("contact either myself"
// needs "me", while "if either myself" needs "I").
const TRANSITIVE_GOVERNORS = new Set([
    "send", "give", "ask", "invite", "include", "contact", "email", "call",
    "bring", "take", "pass", "share", "forward", "cc", "notify", "let",
    "help", "see", "hear", "watch",
]);
/**
 * Whether the either/neither/both phrase starting at `keywordStart` sits in
 * an object slot (after a preposition or transitive verb: "to either
 * myself" → "me") or a subject slot ("if either myself" → "I").
 *
 * Defaults to subject: a conjunction, comma or clause boundary before the
 * keyword means nothing governs the phrase, and the reflexive is in subject
 * position by elimination.
 */
function reflexiveSlotCase(text, keywordStart) {
    const before = contextBefore(text, keywordStart);
    if (PREPOSITION_BEFORE.test(before))
        return "object";
    const previous = /([\p{L}']+)\s*$/u.exec(before)?.[1]?.toLocaleLowerCase();
    if (!previous || SUBJECT_SLOT_AUX.has(previous))
        return "subject";
    if (VERB_HINTS.has(previous) || /(ed|ing)$/u.test(previous) || TRANSITIVE_GOVERNORS.has(previous))
        return "object";
    return "subject";
}
const REFLEXIVE_NEXT_WORD_EXCLUDED = new Set([
    "and", "or", "nor", "the", "a", "an", "to", "of", "for", "with",
    "by", "from", "in", "on", "at", "as", "but", "if", "that",
]);
function reflexiveFollowedByVerb(text, reflexiveEnd) {
    const next = /\s+([\p{L}']+)/u.exec(text.slice(reflexiveEnd))?.[1]?.toLocaleLowerCase();
    if (!next || REFLEXIVE_NEXT_WORD_EXCLUDED.has(next))
        return false;
    return SUBJECT_SLOT_AUX.has(next)
        || VERB_HINTS.has(next)
        || /(ed|ing|es)$/u.test(next);
}
/**
 * A reflexive pronoun standing in for a plain personal pronoun.
 *
 * "Either myself or my colleague" and "myself will attend" are
 * hypercorrections: a reflexive needs its antecedent in the clause ("I
 * myself will attend", "he fixed it himself"), and without one the
 * subject slot takes "I" and the object slot "me". The emphatic uses
 * never match: they follow their antecedent mid-clause, while both patterns
 * here are anchored where no antecedent can stand — after either/neither/
 * both, or at a sentence boundary followed by a verb.
 *
 * Mid-clause coordination ("John and myself attended") is deliberately not
 * covered: telling a subject ("John and I") from an object ("for John and
 * me") there needs government analysis this rule does not attempt. A miss,
 * never a false positive.
 */
function findReflexiveSubjects(text, preferences) {
    const issues = [];
    const push = (start, original, replacement, slot) => {
        pushIssue(issues, makeIssue("grammar-reflexive-subject", start, start + original.length, original, preserveCase(original, replacement), "grammar", "high", "Check the reflexive pronoun", slot === "subject"
            ? `“${original}” cannot be the subject of a clause on its own — the reflexive needs its antecedent (“I myself”). Use the subject pronoun “${replacement}” here.`
            : `After a preposition or verb the reflexive needs its antecedent in the clause. Use the object pronoun “${replacement}” here.`, 0.9, preferences));
    };
    for (const match of text.matchAll(new RegExp(`\\b(either|neither|both)\\s+(${REFLEXIVE_ALTERNATION})\\s+(or|nor|and)\\b`, "giu"))) {
        const original = match[2] ?? "";
        const lower = original.toLocaleLowerCase();
        const slot = reflexiveSlotCase(text, match.index ?? 0);
        const replacement = (slot === "subject" ? REFLEXIVE_SUBJECTIVE : REFLEXIVE_OBJECTIVE)[lower] ?? original;
        const wordStart = (match.index ?? 0) + (match[0]?.indexOf(original) ?? 0);
        push(wordStart, original, replacement, slot);
    }
    for (const match of text.matchAll(new RegExp(`(^|[.!?]\\s+)(${REFLEXIVE_ALTERNATION})\\b`, "giu"))) {
        const original = match[2] ?? "";
        const start = (match.index ?? 0) + (match[1]?.length ?? 0);
        if (!reflexiveFollowedByVerb(text, start + original.length))
            continue;
        const replacement = REFLEXIVE_SUBJECTIVE[original.toLocaleLowerCase()] ?? original;
        push(start, original, replacement, "subject");
    }
    return issues;
}
function articleFor(word) {
    const lower = word.toLocaleLowerCase();
    if (/^[A-Z]{2,}/u.test(word) && /^(?:u|uk|un|url|uuid|ui|usb|utc)/iu.test(word))
        return "a";
    if (ARTICLE_AN_EXCEPTIONS.has(lower))
        return "an";
    if (ARTICLE_A_SOUND_PREFIXES.test(lower))
        return "a";
    return /^[aeiou]/u.test(lower) ? "an" : "a";
}
function nounLooksPlural(word) {
    const lower = word.toLocaleLowerCase();
    if (["children", "criteria", "media", "men", "people", "results", "women"].includes(lower))
        return true;
    if (!lower.endsWith("s"))
        return false;
    return !/(?:analysis|basis|business|class|gas|glass|is|mathematics|news|physics|series|species|status|ss|us)$/u.test(lower);
}
/**
 * Whether the whole draft is written without letter case.
 *
 * Chat messages, quick notes and semi-formal messages are routinely typed
 * entirely in lower case. In that register the missing capital is not a slip:
 * there is no capital to be missing anywhere in the draft, so the choice is
 * consistent, and consistency is what tells a deliberate voice from an error.
 * Reporting every sentence of such a message (a four-sentence note produced
 * four findings, plus one for each "i") is the single noisiest class of false
 * positive we had on ordinary text, and it landed hardest in the extension,
 * whose main job is short messages on web forms.
 *
 * Two conditions keep this from becoming a blanket exemption.
 *
 * 1. A draft that contains *any* capital letter has casing in play, so a
 *    lower-case sentence in it is still a genuine inconsistency worth
 *    reporting. One capital word anywhere — a name, an acronym — switches the
 *    rules back on for the whole draft.
 *
 * 2. A register needs a body of text to exist. The calibration corpus pins the
 *    reported side: a four-word caseless fragment ("this draft is ready.") must
 *    still be flagged. Ten words leaves a deliberate margin above that — at
 *    ten words the writer has written a message, not an unfinished sentence —
 *    and the margin is what keeps this a rule about a body of text rather than
 *    a rule about one sentence.
 */
const UNCASED_REGISTER_MIN_WORDS = 10;
function isUncasedDraft(text) {
    if (!text.trim())
        return false;
    // The cheap test first: any capital letter in the draft makes it cased, which
    // is the common case and skips the word count entirely.
    if (/\p{Lu}/u.test(text))
        return false;
    // Count only as far as the threshold. Splitting a long draft into words on
    // every keystroke was measurable work in the analysis loop, and the answer is
    // decided by the tenth word either way.
    const words = /\S+/gu;
    let count = 0;
    while (words.exec(text)) {
        count += 1;
        if (count >= UNCASED_REGISTER_MIN_WORDS)
            return true;
    }
    return false;
}
/**
 * Whether a determiner phrase starting at `position` is the object of a
 * preposition rather than the subject of its clause.
 *
 * "Costs attributable to the restructuring were met" was reported as an
 * agreement error because the pattern saw "the restructuring were". The real
 * subject is "Costs"; "the restructuring" is what the costs are attributable
 * to. Agreement cannot be judged from a noun that a preposition governs, so the
 * determiner patterns must skip those phrases.
 *
 * Words that can also open a clause — "as", "since", "until", "after" — are
 * deliberately absent: in "as the results are clear" the determiner phrase *is*
 * the subject, and skipping it would hide the agreement error the rule exists
 * to catch.
 */
const PREPOSITION_BEFORE = /(?:^|[^\p{L}])(?:about|above|across|against|along|among|around|at|behind|below|beneath|beside|between|beyond|by|despite|during|except|for|from|in|inside|into|near|of|off|on|onto|outside|over|past|per|through|throughout|to|toward|towards|under|upon|via|with|within|without)\s+$/iu;
function isPrepositionalObject(text, position) {
    return position > 0 && PREPOSITION_BEFORE.test(contextBefore(text, position));
}
/**
 * Whether a verb sits in a hypothetical clause that takes the subjunctive.
 *
 * "If the aggregate were published" is correct English: after "if", "were"
 * applies to every person. Treating it as a plural verb disagreeing with a
 * singular subject reported a grammar error on correct writing, so the "were"
 * agreement fix is withheld inside those clauses.
 */
/**
 * The base form of a third-person singular lexical verb, or null when `word`
 * is not shaped like one.
 *
 * Consonant + "ies" takes "y" ("studies" -> "study") while vowel + "ies"
 * takes "ie" ("dies" -> "die"); sibilant and -o endings take "es"
 * ("watches" -> "watch", "goes" -> "go"); the rest drop a single "s"
 * except double-s endings ("class" is a noun, not "clas" + "s"). Inputs
 * shorter than four letters are never verb forms worth judging ("as", "is").
 */
function toBaseVerbForm(word) {
    if (word.length < 4)
        return null;
    if (word.endsWith("ies")) {
        const stem = word.slice(0, -3);
        return /[aeiou]$/u.test(stem) ? `${stem}ie` : `${stem}y`;
    }
    if (/(?:s|x|z|ch|sh|o)es$/u.test(word))
        return word.slice(0, -2);
    if (word.endsWith("s") && !word.endsWith("ss"))
        return word.slice(0, -1);
    return null;
}
/**
 * The third-person singular of a base-form lexical verb.
 *
 * Sibilant and -o endings take "es" ("pass" -> "passes", "go" ->
 * "goes"); a consonant + "y" takes "ies" ("study" -> "studies") while a
 * vowel + "y" just takes "s" ("play" -> "plays"); the rest take "s".
 */
function toThirdSingular(base) {
    if (/(?:s|x|z|ch|sh|o)$/u.test(base))
        return `${base}es`;
    if (/[^aeiou]y$/u.test(base))
        return `${base.slice(0, -1)}ies`;
    return `${base}s`;
}
function inHypotheticalClause(text, position) {
    const boundaries = [".", "!", "?", "\n"].map((mark) => text.lastIndexOf(mark, position - 1));
    const clauseStart = Math.max(...boundaries) + 1;
    return /\b(?:if|wish|as though|as if|suppose|supposing)\b/iu.test(text.slice(clauseStart, position));
}
function findPrecisionGrammarIssues(text, preferences, document = parseDocument(text)) {
    const issues = [];
    const lowerText = text.toLocaleLowerCase();
    const present = new Set();
    for (const match of lowerText.matchAll(/\b(i|me|myself|seen|who)\b/g))
        present.add(match[1] ?? "");
    const apostrophe = text.includes("'") || text.includes("’");
    const scanText = (pattern, gate) => (gate ? text.matchAll(pattern) : NO_MATCHES);
    for (const match of text.matchAll(/\b(the|a|an|this|that|my|your)\s+\1\b/giu)) {
        const start = match.index ?? 0;
        const duplicate = match[1] ?? "";
        const duplicateStart = start + match[0].lastIndexOf(duplicate);
        pushIssue(issues, makeIssue("grammar-duplicate-determiner", duplicateStart, duplicateStart + duplicate.length, duplicate, "", "grammar", "high", "Repeated determiner", "Remove the duplicated determiner so the sentence reads cleanly.", 0.995, preferences));
    }
    for (const match of text.matchAll(/\b(a|an)\s+([\p{L}][\p{L}'’-]*)/giu)) {
        const article = (match[1] ?? "").toLocaleLowerCase();
        const expected = articleFor(match[2] ?? "");
        if (article === expected)
            continue;
        const start = (match.index ?? 0) + (match[0].toLocaleLowerCase().indexOf(article));
        pushIssue(issues, makeIssue("grammar-article-agreement", start, start + article.length, match[1] ?? article, preserveCase(match[1] ?? article, expected), "grammar", "medium", "Check the article", `Use “${expected}” before “${match[2]}” in this context.`, 0.9, preferences));
    }
    // Plural-looking nouns that are singular or number-ambiguous in ordinary
    // prose: academic fields take singular agreement, and "data"/"media" are
    // correctly plural in technical and academic registers. A precision rule
    // declines to judge them rather than "fixing" correct prose.
    const AMBIGUOUS_NUMBER_NOUNS = /(?:headquarters|means|economics|statistics|politics|ethics|linguistics|classics|data|media)$/iu;
    // Subjects that are plural (or number-ambiguous) without ending in -s:
    // plural pronouns, generic plurals ("the rich get richer"), adjectives
    // used as plural nouns ("the poor show little interest"), ordinals used
    // collectively ("the first show courage"), and invariant nouns.
    const PLURAL_OR_AMBIGUOUS_SUBJECTS = new Set([
        "i", "you", "we", "they", "first", "second", "third", "fourth", "fifth",
        "last", "best", "worst", "rest", "most", "least", "following",
        "poor", "rich", "young", "old", "elderly", "unemployed", "homeless",
        "blind", "deaf", "disabled", "needy", "wealthy", "brave", "meek",
        "accused", "dead", "living", "missing", "wounded",
        "data", "media", "police", "sheep", "deer", "fish", "aircraft", "offspring",
        "couple", "pair", "youth",
    ]);
    // En-GB collective nouns take plural agreement ("Our team show promise"
    // is correct in London). In en-US the singular is required, so the rule
    // still fires there.
    const COLLECTIVE_NOUNS_GB = new Set([
        "team", "committee", "government", "family", "company", "jury", "audience",
        "staff", "crew", "council", "board", "parliament", "cabinet", "firm",
        "group", "class", "club", "party", "band", "orchestra", "choir", "troupe",
        "public", "press", "management", "workforce", "enemy", "crowd", "majority",
        "minority",
    ]);
    const agreementPatterns = [
        [/\b(he|she|it)\s+(are|were|have|do)\b/giu, { are: "is", were: "was", have: "has", do: "does" }],
        [/\b(they|we|you)\s+(is|was|has|does)\b/giu, { is: "are", was: "were", has: "have", does: "do" }],
        [/\b(?:the|this|that|my|your|our|their)\s+([\p{L}][\p{L}'’-]*)\s+(is|was|has|does)\b/giu, { is: "are", was: "were", has: "have", does: "do" }],
        [/\b(?:the|this|that|my|your|our|their)\s+([\p{L}][\p{L}'’-]*)\s+(are|were|have|do)\b/giu, { are: "is", were: "was", have: "has", do: "does" }],
        [/\b(?:the|these|those)\s+(?:latest|final|overall|main|primary|key|new|old)\s+([\p{L}][\p{L}'’-]*)\s+(is|was|has|does|are|were|have|do)\b/giu, { is: "are", was: "were", has: "have", does: "do", are: "is", were: "was", have: "has", do: "does" }],
    ];
    for (const [pattern, replacements] of agreementPatterns) {
        for (const match of text.matchAll(pattern)) {
            const subject = match[1] ?? "";
            const verb = match[2] ?? "";
            // Only the determiner patterns can be thrown off by sentence structure;
            // "he/she/it" and "they/we/you" are unambiguous subjects.
            const determinerLed = /^(?:the|this|that|these|those|my|your|our|their)\b/iu.test(match[0]);
            // A personal pronoun after a determiner agrees with itself: "that it
            // is" and "that they are" are correct English, and the pronoun-led
            // patterns above already own the cases where they are wrong. Without
            // this, every relative clause with a pronoun subject was reported.
            // "I" is not exempt: no above pattern covers it, and "that I is"
            // is always wrong.
            const pronounSubject = ["he", "she", "it", "they", "we", "you"].includes(subject.toLocaleLowerCase());
            if (determinerLed && pronounSubject)
                continue;
            if (determinerLed && AMBIGUOUS_NUMBER_NOUNS.test(subject))
                continue;
            // Plural-by-meaning subjects ("the poor are", "the police have", "the
            // rest were", "the following are") are correct English even though they
            // do not end in -s. The lexical-verb loop below already skips them.
            if (determinerLed && PLURAL_OR_AMBIGUOUS_SUBJECTS.has(subject.toLocaleLowerCase()))
                continue;
            // En-GB collective nouns take plural agreement ("the team are ready",
            // "the government have decided"); en-US requires the singular.
            if (determinerLed && preferences.dialect !== "en-US" && COLLECTIVE_NOUNS_GB.has(subject.toLocaleLowerCase()))
                continue;
            const subjectIsPlural = nounLooksPlural(subject);
            // "that"/"this" followed by a verb ending in -s and then "is" is a
            // relative clause ("the rule that applies is simple", "that works is
            // enough"), not a plural noun subject: the -s word is the relative
            // clause's verb. The determiner pattern cannot tell the two apart, so
            // it declines to judge.
            const determiner = /^(the|this|that|these|those|my|your|our|their)\b/iu.exec(match[0])?.[1]?.toLocaleLowerCase() ?? "";
            if ((determiner === "that" || determiner === "this") && subjectIsPlural)
                continue;
            const pluralVerb = ["are", "were", "have", "do"].includes(verb.toLocaleLowerCase());
            const singularVerb = ["is", "was", "has", "does"].includes(verb.toLocaleLowerCase());
            if ((pluralVerb && subjectIsPlural) || (singularVerb && !subjectIsPlural && !pronounSubject))
                continue;
            const start = (match.index ?? 0) + (match[0].lastIndexOf(verb));
            if (determinerLed && isPrepositionalObject(text, match.index ?? 0))
                continue;
            if (verb.toLocaleLowerCase() === "were" && inHypotheticalClause(text, start))
                continue;
            pushIssue(issues, makeIssue("grammar-subject-verb-agreement", start, start + verb.length, verb, preserveCase(verb, replacements[verb.toLocaleLowerCase()] ?? verb), "grammar", "high", "Check subject–verb agreement", "The verb should agree with the subject in number.", 0.94, preferences));
        }
    }
    // Auxiliary verbs end in -s too, but the patterns above own them: "The
    // results is" and "The results has" are already reported with the right
    // fix, so this loop only sees lexical verbs.
    const AUXILIARY_VERB_FORMS = new Set(["is", "are", "was", "were", "has", "have", "does", "do", "am"]);
    for (const match of text.matchAll(/\b(?:the|this|that|my|your|our|their)\s+([\p{L}][\p{L}'’-]*)\s+([\p{L}]+s)\b/giu)) {
        const subject = match[1] ?? "";
        const verb = match[2] ?? "";
        const verbLower = verb.toLocaleLowerCase();
        if (AUXILIARY_VERB_FORMS.has(verbLower))
            continue;
        if (!nounLooksPlural(subject) || AMBIGUOUS_NUMBER_NOUNS.test(subject))
            continue;
        const base = toBaseVerbForm(verbLower);
        // The stripped form must be a known verb: without that, noun-noun
        // compounds ("the sales calls rang") and stray words ("the results as
        // presented") would be "corrected" into nonsense.
        if (!base || !VERB_HINTS.has(base))
            continue;
        const start = (match.index ?? 0) + (match[0].lastIndexOf(verb));
        if (isPrepositionalObject(text, match.index ?? 0))
            continue;
        pushIssue(issues, makeIssue("grammar-subject-verb-agreement", start, start + verb.length, verb, preserveCase(verb, base), "grammar", "high", "Check subject–verb agreement", "The verb should agree with the subject in number.", 0.9, preferences));
    }
    // Singular subject + base-form lexical verb ("The result show"). The mirror
    // image of the loop above: the subject must be singular-looking and the
    // word after it an unambiguous base-form verb. Every guard below is bought
    // with a real false positive the unguarded pattern reported during
    // development, so the rule stays miss-never-FP on correct prose.
    const BASE_FORM_VERBS = new Set([
        "make", "write", "keep", "use", "build", "show", "tell", "need", "want",
        "give", "take", "come", "run", "seem", "appear", "remain", "contain",
        "include", "require", "provide", "offer", "say", "get", "find", "follow",
        "help", "work", "play", "move", "turn", "start", "end", "mean", "leave",
        "change", "grow", "belong", "speak", "drive", "eat", "drink", "stand",
        "cover", "vary",
    ]);
    // Common base-form verbs used only to recognise the real predicate after a
    // noun-noun compound ("The book cover looks good", "The trade show opens
    // tomorrow"). Kept separate from BASE_FORM_VERBS so the guard can see a
    // following verb without widening which words the rule flags.
    const COMMON_VERBS = new Set([
        "accept", "achieve", "act", "add", "agree", "allow", "answer", "apply",
        "argue", "arrive", "ask", "avoid", "become", "begin", "believe", "break",
        "bring", "buy", "call", "carry", "catch", "check", "choose", "claim",
        "close", "compare", "complete", "consider", "continue", "create",
        "decide", "deliver", "depend", "describe", "develop", "die", "differ",
        "discover", "draw", "drop", "expect", "explain", "fall", "feel", "fight",
        "fill", "finish", "fit", "fly", "forget", "happen", "hear", "hold",
        "hope", "improve", "increase", "involve", "join", "know", "lead", "learn",
        "lie", "like", "listen", "live", "look", "lose", "love", "manage",
        "matter", "meet", "mention", "occur", "open", "own", "pay", "prefer",
        "prepare", "present", "produce", "pull", "push", "raise", "reach",
        "read", "realise", "realize", "receive", "recognise", "recognize",
        "reduce", "reflect", "remember", "remove", "repeat", "replace",
        "represent", "rest", "return", "rise", "save", "see", "seek", "sell",
        "send", "serve", "share", "sing", "sit", "sleep", "solve", "stay",
        "stop", "study", "succeed", "suggest", "support", "talk", "teach",
        "tend", "thank", "think", "touch", "travel", "try", "understand",
        "visit", "wait", "walk", "watch", "wear", "wish", "wonder", "worry",
    ]);
    // Past tenses identical to the base form ("The report cost millions" is
    // the past tense, not an agreement error).
    const SAME_FORM_PAST_VERBS = new Set([
        "cost", "hit", "hurt", "cut", "put", "set", "shut", "split", "spread",
        "cast", "burst", "quit", "let", "read", "bid", "thrust",
    ]);
    // The subjunctive after a mandative governor ("demand the result show")
    // takes the base form even with a singular subject.
    const MANDATIVE_GOVERNORS = new Set([
        "demand", "suggest", "require", "request", "propose", "recommend", "insist",
        "ask", "order", "urge", "prefer", "advise", "move", "decree", "stipulate",
    ]);
    const MANDATIVE_NOUNS = new Set([
        "demand", "request", "requirement", "proposal", "recommendation",
        "insistence", "order", "preference",
    ]);
    // Participial adjectives in subject position ("the delivered work") are
    // adjectives, not subjects: the word after them is the head noun, which
    // this rule must not "correct". Genuine errors with an attributive
    // participle ("the detailed report cover …") are conceded as misses —
    // the participial shape is far more often correct business prose.
    const EN_PARTICIPLES = new Set([
        "broken", "chosen", "driven", "fallen", "forgotten", "frozen", "given",
        "hidden", "mistaken", "proven", "risen", "stolen", "taken", "written",
        "beaten", "bitten", "shaken", "torn", "worn", "sunken", "swollen",
    ]);
    // Words after the candidate that prove it is a noun, not a verb: an
    // infinitive ("the right show to watch"), a coordinator ("show and prove"
    // needs two fixes, not a half-fix), an auxiliary ("the take was huge"),
    // or the head of a relative clause ("the one show I like").
    const NOUN_PROVING_FOLLOWERS = new Set([
        "to", "and", "or", "i", "you", "he", "she", "it", "we", "they",
        "who", "which", "whom", "whose", "that",
    ]);
    const verbLike = (word) => {
        if (!word)
            return false;
        if (SUBJECT_SLOT_AUX.has(word) || BASE_FORM_VERBS.has(word))
            return true;
        const base = toBaseVerbForm(word);
        return !!base && (VERB_HINTS.has(base) || BASE_FORM_VERBS.has(base));
    };
    for (const match of text.matchAll(/\b(the|this|that|my|your|our|their)\s+([\p{L}][\p{L}'’-]*)\s+([\p{L}]+)\b/giu)) {
        const subject = match[2] ?? "";
        const verb = match[3] ?? "";
        const subjectLower = subject.toLocaleLowerCase();
        const verbLower = verb.toLocaleLowerCase();
        if (!BASE_FORM_VERBS.has(verbLower) || SAME_FORM_PAST_VERBS.has(verbLower))
            continue;
        if (PLURAL_OR_AMBIGUOUS_SUBJECTS.has(subjectLower))
            continue;
        // A modal or auxiliary in subject position ("That would give us a day")
        // is the head of a verb phrase, not a subject the rule can judge.
        if (SUBJECT_SLOT_AUX.has(subjectLower))
            continue;
        if (nounLooksPlural(subject) || AMBIGUOUS_NUMBER_NOUNS.test(subject))
            continue;
        if (/ed$/u.test(subjectLower) || /ing$/u.test(subjectLower) || EN_PARTICIPLES.has(subjectLower))
            continue;
        if (preferences.dialect !== "en-US" && COLLECTIVE_NOUNS_GB.has(subjectLower))
            continue;
        const matchStart = match.index ?? 0;
        const beforeText = contextBefore(text, matchStart);
        const previousWord = /([\p{L}]+)\s*$/u.exec(beforeText)?.[1]?.toLocaleLowerCase() ?? "";
        // A determiner phrase right after a verb is its object, not the subject:
        // "The product keeps the important work close at hand." The candidate
        // "work" is the head noun of the object phrase, not a verb agreeing with
        // "important". Reported speech without "that" ("She says the result
        // show") is conceded as a miss rather than re-introducing this FP.
        if (verbLike(previousWord) || IRREGULAR_PAST_VERBS.has(previousWord) || TRANSITIVE_GOVERNORS.has(previousWord) || /(?:ed|ing)$/u.test(previousWord))
            continue;
        if (MANDATIVE_GOVERNORS.has(previousWord))
            continue;
        if (previousWord === "that") {
            const governor = /([\p{L}]+)\s+that\s*$/u.exec(beforeText)?.[1]?.toLocaleLowerCase() ?? "";
            if (MANDATIVE_GOVERNORS.has(governor) || MANDATIVE_NOUNS.has(governor))
                continue;
        }
        if (isPrepositionalObject(text, matchStart))
            continue;
        const afterText = contextAfter(text, matchStart + match[0].length);
        const afterMatch = /^\s*([\p{L}']+)([\s\S]*)$/u.exec(afterText);
        const nextWord = (afterMatch?.[1] ?? "").toLocaleLowerCase();
        if (NOUN_PROVING_FOLLOWERS.has(nextWord) || SUBJECT_SLOT_AUX.has(nextWord))
            continue;
        // Noun-noun compounds where a word is verb-shaped: the candidate can be
        // the first modifier ("the show start times vary" — the later verb owns
        // the agreement) or the second noun ("the work offer stands", "the book
        // cover looks good", "the road show came to town" — the real predicate
        // follows it). A past or participial follower is treated as the verb
        // rather than an adjective: "The report cover detailed findings" is
        // conceded as a miss, the same trade the subject guard makes.
        const nextBase = toBaseVerbForm(nextWord);
        if (nextBase && (VERB_HINTS.has(nextBase) || BASE_FORM_VERBS.has(nextBase) || COMMON_VERBS.has(nextBase)))
            continue;
        if (IRREGULAR_PAST_VERBS.has(nextWord) || /(?:ed|ing)$/u.test(nextWord))
            continue;
        const nextNextWord = /^\s*([\p{L}']+)/u.exec(afterMatch?.[2] ?? "")?.[1]?.toLocaleLowerCase() ?? "";
        if (nextWord.endsWith("s") && verbLike(nextNextWord))
            continue;
        if (nextNextWord && (SUBJECT_SLOT_AUX.has(nextNextWord) || IRREGULAR_PAST_VERBS.has(nextNextWord) || /ed$/u.test(nextNextWord) || VERB_HINTS.has(nextNextWord)))
            continue;
        const start = matchStart + (match[0].lastIndexOf(verb));
        pushIssue(issues, makeIssue("grammar-subject-verb-agreement", start, start + verb.length, verb, preserveCase(verb, toThirdSingular(verbLower)), "grammar", "high", "Check subject–verb agreement", "The verb should agree with the subject in number.", 0.88, preferences));
    }
    // Comma splice before a demonstrative subject + be ("…, the other two
    // are …"). The comma joins two independent clauses; the fix starts a new
    // sentence. Narrow by construction: only this/that/these/those + a be
    // verb, and only when the segment before the comma contains a finite verb
    // — greetings and fragments ("Yes, this is fine") have none and are left
    // alone. A preceding colon properly introduces the clause, and "that is
    // to say" parentheticals are idiomatic, so both are excluded.
    const FINITE_VERB_BEFORE_COMMA = /\b(am|is|are|was|were|be|been|being|has|have|had|do|does|did|can|could|shall|should|will|would|may|might|must)\b|[\p{L}]ed\b/iu;
    // A leading subordinator or preposition ("If the text changed, the
    // rewrite is rejected") makes the first half dependent, so the comma
    // joins it to its main clause correctly — there is no splice. The
    // opener can be a single word or a multi-word phrase ("Given that the
    // server was down", "Based on the report", "Even though it failed"):
    // the finite verb inside its complement does not make the first half an
    // independent clause.
    const SUBORDINATE_OPENER = /^\s*(?:(?:if|when|whenever|where|wherever|whoever|whatever|whichever|because|although|though|while|whereas|since|as|unless|until|after|before|once|whether|even|lest|provided|providing|supposing|assuming|given|considering|regarding|concerning|notwithstanding|despite|judging|speaking|looking|talking|seeing|according|compared|thanks|instead|regardless|based|owing|due|following|unlike|like|including|excluding|besides|beyond|versus|via|per|except|save|than|having|during|without|with|for|to|from|by|at|in|on|of|off|down|about|above|against|amid|atop|barring|circa|counting|excepting|minus|pace|past|pending|plus|post|respecting|sans|times|toward|towards|underneath|up|upon|within|worth|near|opposite|round|till|unto|inside|outside|between|among|amongst|around|behind|below|beneath|beside|across|along|through|throughout|over|under|into|onto)\b|(?:in\s+case|in\s+order|in\s+spite\s+of|in\s+addition\s+to|in\s+light\s+of|in\s+view\s+of|in\s+that|in\s+the\s+event|in\s+the\s+case|in\s+the\s+sense|in\s+the\s+hope|in\s+the\s+belief|in\s+the\s+knowledge|in\s+the\s+confidence|in\s+the\s+expectation|in\s+the\s+assumption|in\s+the\s+understanding|in\s+the\s+conviction|in\s+the\s+view|in\s+the\s+opinion|in\s+the\s+face|in\s+the\s+middle|in\s+terms\s+of|in\s+front\s+of|in\s+place\s+of|in\s+return\s+for|on\s+the\s+grounds|on\s+the\s+basis|on\s+the\s+understanding|on\s+the\s+condition|on\s+the\s+assumption|on\s+the\s+premise|on\s+the\s+theory|on\s+top\s+of|on\s+behalf\s+of|on\s+account\s+of|by\s+the\s+time|by\s+means\s+of|by\s+virtue\s+of|by\s+way\s+of|at\s+the\s+time|at\s+the\s+end|at\s+the\s+start|at\s+the\s+same\s+time|with\s+regard\s+to|with\s+respect\s+to|with\s+reference\s+to|with\s+what|for\s+the\s+sake\s+of|for\s+fear\s+that|for\s+fear\s+of|for\s+what|to\s+the\s+extent\s+that|to\s+the\s+degree\s+that|to\s+the\s+point\s+that|to\s+the\s+point\s+where|to\s+the\s+effect\s+that|now\s+that|so\s+that|every\s+time|each\s+time|any\s+time|next\s+time|last\s+time|the\s+moment|the\s+instant|the\s+minute|the\s+day|the\s+first\s+time|the\s+last\s+time|the\s+next\s+time|no\s+matter|that\s+said|that\s+being\s+said|all\s+things\s+considered|having\s+said\s+that|ahead\s+of|out\s+of|up\s+to|prior\s+to)\b)/iu;
    // A leading parenthetical or prepositional phrase ("In fact, …", "On
    // the whole, …", "Based on the report, …", "That said, …") is not part
    // of the clause that follows it. Strip it before the opener check so a
    // genuine splice after the phrase ("In fact, the server was down, the
    // launch was delayed.") is still caught.
    const LEADING_PARENTHETICAL = /^\s*(?:in\s+fact|in\s+short|in\s+brief|in\s+sum|in\s+conclusion|in\s+summary|in\s+general|in\s+particular|in\s+contrast|in\s+comparison|in\s+addition|in\s+reality|in\s+truth|in\s+fairness|in\s+hindsight|in\s+retrospect|in\s+effect|in\s+practice|in\s+theory|in\s+detail|in\s+full|in\s+part|in\s+person|in\s+public|in\s+private|in\s+secret|in\s+advance|in\s+turn|in\s+total|in\s+all|in\s+essence|in\s+a\s+nutshell|in\s+a\s+word|in\s+a\s+sense|in\s+a\s+way|in\s+some\s+ways|in\s+many\s+ways|in\s+most\s+cases|in\s+some\s+cases|in\s+any\s+case|in\s+either\s+case|in\s+that\s+case|in\s+this\s+case|in\s+the\s+same\s+way|in\s+the\s+same\s+vein|in\s+the\s+meantime|in\s+the\s+long\s+run|in\s+the\s+short\s+term|in\s+the\s+long\s+term|in\s+the\s+first\s+place|in\s+the\s+second\s+place|in\s+the\s+last\s+analysis|in\s+the\s+final\s+analysis|in\s+the\s+grand\s+scheme|in\s+the\s+end|in\s+the\s+past|in\s+the\s+future|in\s+the\s+beginning|in\s+other\s+words|in\s+my\s+opinion|in\s+my\s+view|in\s+response|in\s+reply|on\s+the\s+other\s+hand|on\s+the\s+contrary|on\s+the\s+whole|on\s+balance|on\s+average|on\s+occasion|on\s+purpose|on\s+second\s+thought|on\s+the\s+face\s+of\s+it|on\s+the\s+surface|at\s+first|at\s+last|at\s+least|at\s+most|at\s+once|at\s+present|at\s+the\s+moment|at\s+the\s+same\s+time|at\s+the\s+end\s+of\s+the\s+day|by\s+contrast|by\s+comparison|by\s+then|by\s+now|by\s+and\s+large|by\s+the\s+way|by\s+all\s+means|by\s+no\s+means|by\s+chance|by\s+mistake|by\s+accident|by\s+design|by\s+default|by\s+definition|by\s+extension|by\s+implication|by\s+inference|by\s+analogy|for\s+example|for\s+instance|for\s+now|for\s+once|for\s+the\s+most\s+part|for\s+the\s+time\s+being|for\s+all\s+intents\s+and\s+purposes|for\s+what\s+it's\s+worth|for\s+my\s+part|for\s+one\s+thing|for\s+another\s+thing|for\s+starters|for\s+a\s+start|for\s+a\s+change|for\s+the\s+record|for\s+the\s+sake\s+of\s+argument|to\s+be\s+fair|to\s+be\s+honest|to\s+be\s+frank|to\s+be\s+blunt|to\s+be\s+clear|to\s+be\s+sure|to\s+be\s+precise|to\s+be\s+exact|to\s+begin\s+with|to\s+start\s+with|to\s+sum\s+up|to\s+conclude|to\s+recap|to\s+reiterate|to\s+put\s+it\s+simply|to\s+put\s+it\s+mildly|to\s+put\s+it\s+another\s+way|to\s+say\s+the\s+least|to\s+some\s+extent|to\s+a\s+certain\s+extent|to\s+a\s+large\s+extent|to\s+that\s+end|to\s+this\s+end|to\s+that\s+effect|to\s+no\s+avail|to\s+my\s+surprise|to\s+my\s+knowledge|to\s+the\s+best\s+of\s+my\s+knowledge|to\s+the\s+contrary|to\s+the\s+point|to\s+the\s+letter|to\s+the\s+full|to\s+the\s+core|to\s+the\s+bone|to\s+the\s+hilt|to\s+the\s+max|to\s+the\s+nth\s+degree|to\s+the\s+tune\s+of|to\s+the\s+effect\s+that|to\s+the\s+extent\s+that|to\s+the\s+degree\s+that|to\s+the\s+point\s+where|to\s+the\s+point\s+that|to\s+the\s+extent\s+of|to\s+the\s+exclusion\s+of|to\s+the\s+detriment\s+of|to\s+the\s+benefit\s+of|to\s+the\s+advantage\s+of|to\s+the\s+disadvantage\s+of|to\s+the\s+satisfaction\s+of|to\s+the\s+delight\s+of|to\s+the\s+dismay\s+of|to\s+the\s+horror\s+of|to\s+the\s+surprise\s+of|to\s+the\s+amazement\s+of|to\s+the\s+astonishment\s+of|to\s+the\s+annoyance\s+of|to\s+the\s+irritation\s+of|to\s+the\s+frustration\s+of|to\s+the\s+disappointment\s+of|to\s+the\s+embarrassment\s+of|to\s+the\s+relief\s+of|to\s+the\s+joy\s+of|to\s+the\s+pleasure\s+of|to\s+the\s+amusement\s+of|to\s+the\s+entertainment\s+of|to\s+the\s+confusion\s+of|to\s+the\s+bewilderment\s+of|to\s+the\s+consternation\s+of|to\s+the\s+alarm\s+of|to\s+the\s+shock\s+of|to\s+the\s+horror\s+of|with\s+that|with\s+this|with\s+that\s+said|with\s+all\s+that|with\s+all\s+due\s+respect|of\s+course|of\s+all\s+things|of\s+all\s+people|of\s+all\s+places|of\s+all\s+times|of\s+all\s+the\s+nerve|of\s+all\s+the\s+cheek|of\s+all\s+the\s+luck|of\s+all\s+the\s+things|of\s+all\s+the\s+people|of\s+all\s+the\s+places|of\s+all\s+the\s+times|of\s+all\s+the\s+days|of\s+all\s+the\s+nights|of\s+all\s+the\s+weeks|of\s+all\s+the\s+months|of\s+all\s+the\s+years|of\s+all\s+the\s+moments|of\s+all\s+the\s+seconds|of\s+all\s+the\s+minutes|of\s+all\s+the\s+hours|of\s+all\s+the\s+mornings|of\s+all\s+the\s+afternoons|of\s+all\s+the\s+evenings|of\s+all\s+the\s+weekends|of\s+all\s+the\s+holidays|of\s+all\s+the\s+seasons|of\s+all\s+the\s+weather|of\s+all\s+the\s+traffic|of\s+all\s+the\s+gall|of\s+all\s+the\s+audacity|of\s+all\s+the\s+impudence|of\s+all\s+the\s+insolence|of\s+all\s+the\s+impertinence|of\s+all\s+the\s+presumption|of\s+all\s+the\s+effrontery|of\s+all\s+the\s+temerity|of\s+all\s+the\s+brass|that\s+said|that\s+being\s+said|all\s+things\s+considered|having\s+said\s+that|after\s+all|above\s+all)\s*,/iu;
    // A message written entirely without letter case has no sentence
    // conventions either (the terminal-stop rule already treats it that way),
    // and comma splices are normal rhythm in that register — flagging them
    // corrects the register, not the writing.
    const skipCommaSplice = isUncasedDraft(text);
    for (const match of text.matchAll(/,\s*(this|that|these|those|the)\s+((?:[\p{L}'’-]+\s+){0,3}?)(is|are|was|were)\b/giu)) {
        if (skipCommaSplice)
            break;
        const demonstrative = match[1] ?? "";
        const middle = match[2] ?? "";
        const beVerb = (match[3] ?? "").toLocaleLowerCase();
        const commaPosition = match.index ?? 0;
        // "the" needs a subject phrase after it ("the other two are"); a bare
        // "the are" is not English, and the number must agree with a
        // demonstrative ("these is" belongs to the agreement rules, not this one).
        if (demonstrative === "the" && !middle.trim())
            continue;
        const singularBe = ["is", "was"].includes(beVerb);
        const singularDem = ["this", "that"].includes(demonstrative.toLocaleLowerCase());
        if (demonstrative.toLocaleLowerCase() !== "the" && singularBe === !singularDem)
            continue;
        const afterClause = text.slice(commaPosition + match[0].length);
        if (/^\s*to\b/iu.test(afterClause))
            continue;
        const boundaries = [".", "!", "?", ";", "\n", ":"].map((mark) => text.lastIndexOf(mark, commaPosition - 1));
        const clauseStart = Math.max(...boundaries) + 1;
        const beforeClause = text.slice(clauseStart, commaPosition);
        // A leading subordinator or preposition ("If the text changed, the
        // rewrite is rejected") makes the first half dependent, so the comma
        // joins it to its main clause correctly — there is no splice. The
        // opener can be a single word or a multi-word phrase ("Given that the
        // server was down", "Based on the report", "Even though it failed"):
        // the finite verb inside its complement does not make the first half an
        // independent clause.
        let clause = beforeClause;
        const leadingPhrase = /^\s*([^,]+),\s*/u.exec(beforeClause);
        if (leadingPhrase) {
            const phrase = leadingPhrase[1] ?? "";
            const withoutParticiple = phrase.replace(/^\s*[\p{L}]+ed\b/iu, "");
            const phraseHasFiniteVerb = FINITE_VERB_BEFORE_COMMA.test(withoutParticiple)
                || withoutParticiple.split(/[^\p{L}']+/u).some((word) => IRREGULAR_PAST_VERBS.has(word.toLocaleLowerCase()));
            if (!phraseHasFiniteVerb || LEADING_PARENTHETICAL.test(beforeClause))
                clause = beforeClause.slice(leadingPhrase[0].length);
        }
        if (SUBORDINATE_OPENER.test(clause))
            continue;
        const hasFiniteVerb = FINITE_VERB_BEFORE_COMMA.test(beforeClause)
            || beforeClause.split(/[^\p{L}']+/u).some((word) => IRREGULAR_PAST_VERBS.has(word.toLocaleLowerCase()));
        if (!hasFiniteVerb)
            continue;
        const demonstrativeStart = commaPosition + match[0].indexOf(demonstrative, 1);
        const demonstrativeEnd = demonstrativeStart + demonstrative.length;
        const capitalised = demonstrative.charAt(0).toLocaleUpperCase() + demonstrative.slice(1);
        pushIssue(issues, makeIssue("punctuation-comma-splice", commaPosition, demonstrativeEnd, text.slice(commaPosition, demonstrativeEnd), `. ${capitalised}`, "punctuation", "medium", "Possible comma splice", "Two complete sentences are joined by a comma. Start a new sentence here.", 0.8, preferences));
    }
    // Existential agreement ("There is three people", "There are a problem").
    // There is a dummy subject: the verb agrees with the noun phrase after it.
    // Only unambiguous shapes fire. The contracted "there's + plural" is
    // idiomatic in casual speech and deliberately left alone (locked by an
    // FP test); a bare "There is" has no such excuse. Mass and invariant
    // nouns (fish, politics) and "no" determiners are never judged.
    const EXISTENTIAL_PLURALS = new Set([
        "these", "those", "several", "many", "few", "both", "multiple",
        "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
        "eleven", "twelve",
    ]);
    for (const match of text.matchAll(/\b[Tt]here\s+(is)\s+([\p{L}'’-]+|\d+)/gu)) {
        const verb = match[1] ?? "";
        const followed = (match[2] ?? "").toLocaleLowerCase();
        const isDigitPlural = /^\d+$/u.test(followed) && Number.parseInt(followed, 10) >= 2;
        if (!isDigitPlural && !EXISTENTIAL_PLURALS.has(followed)
            && !(nounLooksPlural(followed) && !AMBIGUOUS_NUMBER_NOUNS.test(followed)))
            continue;
        const start = (match.index ?? 0) + (match[0].lastIndexOf(verb));
        pushIssue(issues, makeIssue("grammar-subject-verb-agreement", start, start + verb.length, verb, preserveCase(verb, "are"), "grammar", "high", "Check subject–verb agreement", "The verb should agree with the subject in number.", 0.92, preferences));
    }
    // "There are a lot of reasons" and "a few/great many" are correct, so
    // the a/an branch skips collective determiners; "one or two" takes the
    // plural by proximity, so that "one" is skipped too.
    const COLLECTIVE_AFTER_A = new Set([
        "lot", "number", "couple", "few", "many", "group", "series", "range",
        "total", "variety", "deal", "dozen", "hundred", "thousand", "million",
    ]);
    for (const match of text.matchAll(/\b[Tt]here\s+(are)\s+(a|an|one|each|every|this|that)\b/giu)) {
        const verb = match[1] ?? "";
        const determiner = (match[2] ?? "").toLocaleLowerCase();
        const afterDeterminer = /^\s+([\p{L}'’-]+)/u.exec(text.slice((match.index ?? 0) + match[0].length))?.[1]?.toLocaleLowerCase() ?? "";
        if ((determiner === "a" || determiner === "an") && COLLECTIVE_AFTER_A.has(afterDeterminer))
            continue;
        if (determiner === "one" && afterDeterminer === "or")
            continue;
        const start = (match.index ?? 0) + (match[0].lastIndexOf(verb));
        pushIssue(issues, makeIssue("grammar-subject-verb-agreement", start, start + verb.length, verb, preserveCase(verb, "is"), "grammar", "high", "Check subject–verb agreement", "The verb should agree with the subject in number.", 0.92, preferences));
    }
    // The object of a preposition coordinated with "I" ("between you and I",
    // "he gave it to John and I"). A preposition always governs the objective
    // case, so the stranded "I" is corrected to "me" — always lowercase, since
    // a capitalised "I" never legitimately follows a coordinator here and
    // preserveCase would produce "Me". When a verb follows the "I" the
    // coordinator belongs to a new clause ("for work and I need a break"), so
    // verb-followers are left alone.
    const OBJECT_PREPOSITIONS = new Set([
        "between", "for", "with", "to", "from", "by", "of", "about", "against",
        "among", "around", "without", "toward", "towards", "upon", "via",
        "including", "except", "besides",
    ]);
    for (const match of scanText(/\b([\p{L}]+)\s+((?:you|me|him|her|us|them|[\p{L}][\p{L}'’-]*)(?:\s*,\s*[\p{L}][\p{L}'’-]*)*\s+(?:and|or)\s+)+(I)\b/gu, present.has("i"))) {
        if (!OBJECT_PREPOSITIONS.has((match[1] ?? "").toLocaleLowerCase()))
            continue;
        const pronoun = match[3] ?? "";
        if (pronoun !== "I")
            continue;
        const afterPronoun = /^\s*([\p{L}']+)/u.exec(text.slice((match.index ?? 0) + match[0].length))?.[1]?.toLocaleLowerCase() ?? "";
        if (verbLike(afterPronoun) || SUBJECT_SLOT_AUX.has(afterPronoun))
            continue;
        const start = (match.index ?? 0) + match[0].length - 1;
        pushIssue(issues, makeIssue("grammar-object-pronoun", start, start + 1, "I", "me", "grammar", "high", "Check the pronoun case", "After a preposition, use “me” (“between you and me”), not “I”.", 0.9, preferences));
    }
    // Double comparatives and superlatives ("more better", "most biggest").
    // "More"/"most" never precede an already-inflected form, so a curated
    // set is enough — morphology alone would catch nouns like "water" and
    // "power". Hyphenated compounds ("best-sellers") are excluded.
    const DOUBLE_COMPARATIVES = new Set([
        "better", "best", "worse", "worst", "lesser", "least",
        "bigger", "biggest", "smaller", "smallest", "greater", "greatest",
        "higher", "highest", "lower", "lowest", "larger", "largest",
        "faster", "fastest", "stronger", "strongest", "longer", "longest",
        "newer", "newest", "older", "oldest", "younger", "youngest",
        "easier", "easiest", "happier", "happiest", "simpler", "simplest",
        "earliest", "latest", "taller", "tallest", "shorter", "shortest",
        "quicker", "quickest", "slower", "slowest", "sooner",
        "louder", "loudest", "quieter", "quietest", "brighter",
        "darker", "darkest", "warmer", "warmest", "colder", "coldest",
        "harder", "hardest", "deeper", "deepest", "closer", "closest",
        "wider", "widest", "cleaner", "cleanest", "cheaper", "cheapest",
        "safer", "safest", "nicer", "nicest", "poorer", "poorest",
        "richer", "richest",
    ]);
    for (const match of text.matchAll(/\b(more|most|less|least)\s+([\p{L}][\p{L}'’-]*)(?!-)/giu)) {
        const trigger = match[1] ?? "";
        const adjective = match[2] ?? "";
        if (!DOUBLE_COMPARATIVES.has(adjective.toLocaleLowerCase()))
            continue;
        const start = match.index ?? 0;
        pushIssue(issues, makeIssue("grammar-double-comparative", start, start + match[0].length, match[0], preserveCase(trigger, adjective), "grammar", "high", "Remove the double comparative", `“${adjective}” already compares; drop “${trigger.toLocaleLowerCase()}”.`, 0.9, preferences));
    }
    // Perfect forms take the past participle, never the simple past ("I have
    // went" -> "gone", "could have saw" -> "seen"). Only forms where past
    // and participle differ are listed, so correct writing ("have taken",
    // "have cut") never matches. Guarded readings: determiners before
    // tool-nouns ("have a saw"), bit-parts, lay members, dove-grey paint,
    // hyphenated compounds, and Titlecase proper nouns. "rose" is deliberately
    // absent: after have it is far more often a flower. "gotten" maps to
    // "got", the en-GB form.
    const HAVE_TO_PARTICIPLE = {
        went: "gone", came: "come", became: "become", overcame: "overcome",
        saw: "seen", took: "taken", mistook: "mistaken", undertook: "undertaken",
        shook: "shaken", stole: "stolen", spoke: "spoken", broke: "broken",
        chose: "chosen", drove: "driven", wrote: "written", rode: "ridden",
        tore: "torn", wore: "worn", swore: "sworn", bore: "borne", born: "borne",
        fell: "fallen", forgot: "forgotten", gave: "given", hid: "hidden",
        withdrew: "withdrawn", underwent: "undergone", overtook: "overtaken",
        ate: "eaten", drank: "drunk", swam: "swum", began: "begun", ran: "run",
        sang: "sung", rang: "rung", sank: "sunk", sprang: "sprung",
        stank: "stunk", shrank: "shrunk", blew: "blown", drew: "drawn",
        flew: "flown", froze: "frozen", grew: "grown", knew: "known",
        threw: "thrown", did: "done", woke: "woken", beat: "beaten",
        bit: "bitten", lay: "lain", dove: "dived", gotten: "got",
    };
    const HAVE_PAST_PATTERN = Object.keys(HAVE_TO_PARTICIPLE).sort((a, b) => b.length - a.length).join("|");
    // A determiner just before the verb ("have a saw") is the noun reading,
    // never the perfect tense.
    const DETERMINER_BEFORE_NOUN = /(?:^|[^\p{L}])(?:a|an|the|this|that|these|those|my|your|his|her|its|our|their|some|any|no|every|each|several|many|few|two|three|four|five|six|seven|eight|nine|ten|both|all|other|another|such|what|which|whose)\s+$/iu;
    const BIT_PART_FOLLOWERS = new Set(["part", "role", "parts", "roles"]);
    const LAY_MEMBER_FOLLOWERS = new Set(["member", "members", "person", "people", "reader", "readers"]);
    const isTitlecaseProperNoun = (word) => /^[A-Z][a-z]/u.test(word);
    const nextWordAfter = (position) => /^\s*([\p{L}']+)/u.exec(text.slice(position))?.[1]?.toLocaleLowerCase() ?? "";
    const pushHaveParticiple = (match) => {
        const past = match[1] ?? "";
        const pastLower = past.toLocaleLowerCase();
        const participle = HAVE_TO_PARTICIPLE[pastLower];
        if (!participle)
            return;
        if (isTitlecaseProperNoun(past))
            return;
        const verbStart = (match.index ?? 0) + (match[0]?.lastIndexOf(past) ?? 0);
        if (text[verbStart + past.length] === "-")
            return;
        const before = contextBefore(text, verbStart);
        if (["saw", "bit", "spoke", "drove", "bore", "beat", "lay", "dove"].includes(pastLower) && DETERMINER_BEFORE_NOUN.test(before))
            return;
        const follower = nextWordAfter(verbStart + past.length);
        if (pastLower === "bit" && BIT_PART_FOLLOWERS.has(follower))
            return;
        if (pastLower === "lay" && LAY_MEMBER_FOLLOWERS.has(follower))
            return;
        if (pastLower === "dove" && (follower === "grey" || follower === "gray"))
            return;
        if (pastLower === "beat" && ["writer", "writers", "reporter", "reporters", "journalist", "journalists", "poet", "poets", "cop", "cops"].includes(follower))
            return;
        if (pastLower === "fell" && ["walk", "walks", "walking", "runner", "runners", "running", "race", "races"].includes(follower))
            return;
        if (pastLower === "spoke" && ["wheel", "wheels", "wrench", "wrenches"].includes(follower))
            return;
        pushIssue(issues, makeIssue("grammar-verb-participle", verbStart, verbStart + past.length, past, preserveCase(past, participle), "grammar", "high", "Check the verb form", `After “have”, use the past participle (“have ${participle}”), not the simple past (“${pastLower}”).`, 0.9, preferences));
    };
    for (const match of text.matchAll(new RegExp(`\\b(?:have|has|had|having|haven't|hasn't|hadn't)(?:\\s+not\\b)?(?:\\s+[\\p{L}][\\p{L}'’-]*\\b)?(?:\\s+(?:already|never|ever|just|recently|always|often|sometimes|rarely|still)\\b){0,2}\\s+(${HAVE_PAST_PATTERN})\\b`, "giu")))
        pushHaveParticiple(match);
    for (const match of scanText(new RegExp(`\\b[\\p{L}]+(?:['’]ve|['’]s|['’]d)(?:\\s+not\\b)?(?:\\s+(?:already|never|ever|just|recently|always|often|sometimes|rarely|still)\\b){0,2}\\s+(${HAVE_PAST_PATTERN})\\b`, "giu"), apostrophe))
        pushHaveParticiple(match);
    // After do/does/did the verb is the base form ("didn't went" ->
    // "didn't go"). Every key differs from its base, so correct writing
    // never matches; Titlecase guards proper nouns ("Did Rose call?").
    const DID_TO_BASE = {
        went: "go", came: "come", saw: "see", took: "take", made: "make",
        got: "get", knew: "know", thought: "think", felt: "feel",
        became: "become", brought: "bring", began: "begin", kept: "keep",
        held: "hold", wrote: "write", stood: "stand", heard: "hear",
        meant: "mean", paid: "pay", met: "meet", ran: "run", sat: "sit",
        spoke: "speak", drove: "drive", broke: "break", chose: "choose",
        wore: "wear", tore: "tear", fell: "fall", forgot: "forget",
        gave: "give", hid: "hide", rode: "ride", rang: "ring", rose: "rise",
        sank: "sink", sang: "sing", shook: "shake", shot: "shoot",
        slept: "sleep", slid: "slide", stole: "steal", stuck: "stick",
        struck: "strike", swore: "swear", swept: "sweep", swung: "swing",
        threw: "throw", woke: "wake", won: "win", lost: "lose", sold: "sell",
        sent: "send", spent: "spend", built: "build", lent: "lend",
        said: "say", did: "do", done: "do", had: "have",
        has: "have", was: "be", were: "be", been: "be", ate: "eat",
        drank: "drink", swam: "swim", blew: "blow", drew: "draw",
        flew: "fly", froze: "freeze", grew: "grow", withdrew: "withdraw",
        undertook: "undertake", mistook: "mistake", bore: "bear", bit: "bite",
        dug: "dig", found: "find", founded: "found",
        stung: "sting", strung: "string", flung: "fling",
        clung: "cling", slung: "sling", hung: "hang", wept: "weep",
        crept: "creep", dreamt: "dream", learnt: "learn", burnt: "burn",
        spoilt: "spoil", spelt: "spell", spilt: "spill", smelt: "smell",
        knelt: "kneel", dealt: "deal", shone: "shine", lit: "light",
        led: "lead", laid: "lay", lain: "lie", dove: "dive", pled: "plead",
        gotten: "get",
    };
    const DID_PAST_PATTERN = Object.keys(DID_TO_BASE).sort((a, b) => b.length - a.length).join("|");
    for (const match of text.matchAll(new RegExp(`\\b(?:do|does|did|don't|doesn't|didn't|don’t|doesn’t|didn’t)(?:\\s+not\\b)?(?:\\s+[\\p{L}][\\p{L}'’-]*\\b)?\\s+(${DID_PAST_PATTERN})\\b`, "giu"))) {
        const past = match[1] ?? "";
        const pastLower = past.toLocaleLowerCase();
        const base = DID_TO_BASE[pastLower];
        if (!base || isTitlecaseProperNoun(past))
            continue;
        const verbStart = (match.index ?? 0) + (match[0]?.lastIndexOf(past) ?? 0);
        const didFollower = nextWordAfter(verbStart + past.length);
        if (pastLower === "bit" && BIT_PART_FOLLOWERS.has(didFollower))
            continue;
        if (pastLower === "dove" && (didFollower === "grey" || didFollower === "gray"))
            continue;
        if (pastLower === "found" && ["objects", "items", "artefacts", "artifacts", "remains", "fossils"].includes(didFollower))
            continue;
        if (pastLower === "saw" && ["through", "off", "apart", "up", "down"].includes(didFollower))
            continue;
        pushIssue(issues, makeIssue("grammar-verb-base", verbStart, verbStart + past.length, past, preserveCase(past, base), "grammar", "high", "Check the verb form", `After “did”, use the base verb (“did ${base}”), not the past tense (“${pastLower}”).`, 0.9, preferences));
    }
    // A bare "seen" after a pronoun is nonstandard ("I seen" -> "I saw"):
    // the participle needs its auxiliary. Adjacency is the whole test — "I
    // have seen" and "rarely seen" never match because have (or an adverb)
    // stands between.
    for (const match of scanText(/\b(i|you|he|she|it|we|they|who)\s+(seen)\b/giu, present.has("seen"))) {
        const pronoun = match[1] ?? "";
        const seen = match[2] ?? "";
        const start = (match.index ?? 0) + (match[0]?.lastIndexOf(seen) ?? 0);
        pushIssue(issues, makeIssue("grammar-verb-participle", start, start + seen.length, seen, preserveCase(seen, "saw"), "grammar", "high", "Check the verb form", `“Seen” needs “have” (“have seen”); on its own, use “saw” (“${pronoun} saw”).`, 0.9, preferences));
    }
    // Singular distributives take singular verbs ("each have" -> "has",
    // "everyone don't" -> "doesn't"). The verb list is closed: only plural
    // verb forms match, so correct singulars never fire. Guards: time
    // adverbials ("every day do your best"), reciprocals ("each other"),
    // plural middle nouns (a determiner error, not a verb error), neither/nor
    // inversion ("neither have I"), mandative subjunctives ("require each
    // have"), and hypothetical "were".
    const EACH_BASES = [
        "want", "need", "like", "love", "hate", "know", "think", "feel",
        "seem", "appear", "believe", "consider", "prefer", "remember",
        "forget", "try", "study", "carry", "worry", "hurry", "cry",
        "fly", "say", "pay", "play", "stay", "enjoy", "agree", "see",
        "make", "take", "come", "run", "get", "find", "follow", "help",
        "work", "move", "start", "end", "mean", "leave", "change",
        "grow", "belong", "speak", "drive", "eat", "drink", "stand",
        "cover", "vary", "require", "provide", "offer", "include",
        "contain", "remain", "show", "tell", "use", "keep", "write", "build",
    ];
    const EACH_VERB_PATTERN = ["haven't", "don't", "have", "are", "were", "do", ...EACH_BASES].join("|");
    const EACH_TIME_WORDS = new Set(["day", "days", "morning", "evening", "night", "week", "weeks", "month", "months", "year", "years", "time"]);
    // A bare "each" before a verb that is also a noun ("each change", "each
    // build", "each make of car") is usually a determiner + noun phrase, not
    // the pronoun "each" + verb. Only a direct object after the candidate
    // proves the verb frame ("each change their mind", "each need a break");
    // an auxiliary, preposition, relative, conjunction or end of clause is
    // the noun phrase's own predicate or modifier ("each change is reviewed",
    // "each change to the document", "each change and each update").
    const EACH_OBJECT_FOLLOWERS = new Set([
        "a", "an", "the", "my", "your", "his", "her", "its", "our", "their",
        "me", "you", "him", "us", "them", "it",
    ]);
    const EACH_BASE_VERBS = new Set(EACH_BASES);
    const EACH_TO_SINGULAR = { have: "has", are: "is", were: "was", do: "does", "don't": "doesn't", "haven't": "hasn't" };
    for (const match of text.matchAll(new RegExp(`\\b(each|everyone|everybody|anyone|anybody|someone|somebody|nobody|every\\s+one|no\\s+one|any\\s+one|either|neither)\\b((?:\\s+of\\b(?:\\s+(?:the\\b)?[\\p{L}']+){1,3})?)((?:\\s+[\\p{L}']+){0,2}?)\\s+(${EACH_VERB_PATTERN})\\b`, "giu"))) {
        const keyword = (match[1] ?? "").toLocaleLowerCase().replace(/\s+/gu, " ");
        const ofPhrase = match[2] ?? "";
        const middleWords = (match[3] ?? "").trim().split(/\s+/u).filter(Boolean).map((word) => word.toLocaleLowerCase());
        const verb = match[4] ?? "";
        const verbLower = verb.toLocaleLowerCase();
        const previousWord = /([\p{L}']+)\s*$/u.exec(contextBefore(text, match.index ?? 0))?.[1]?.toLocaleLowerCase() ?? "";
        const previousBase = previousWord ? toBaseVerbForm(previousWord) : null;
        const previousIsVerb = !!previousBase && (VERB_HINTS.has(previousBase) || BASE_FORM_VERBS.has(previousBase) || COMMON_VERBS.has(previousBase));
        // "each"/"either"/"neither" after a plural subject is distributive
        // ("they each have a role", "the students each change their mind",
        // "they either change the settings or leave"): the verb agrees with the
        // plural subject, not with the distributive. A verb ending in -s before
        // the keyword ("the report says each have") is not a plural noun.
        if (previousWord && (keyword === "each" || keyword === "either" || keyword === "neither")) {
            if (["they", "we", "you"].includes(previousWord)
                || PLURAL_OR_AMBIGUOUS_SUBJECTS.has(previousWord)
                || (nounLooksPlural(previousWord) && !previousIsVerb)
                || (preferences.dialect !== "en-US" && COLLECTIVE_NOUNS_GB.has(previousWord)))
                continue;
        }
        if (middleWords.includes("other"))
            continue;
        // A modal or auxiliary between the keyword and the verb ("nobody could
        // say", "each will have") puts the verb in a verb phrase the
        // distributive does not govern, so there is no agreement to judge.
        if (middleWords.some((word) => SUBJECT_SLOT_AUX.has(word)))
            continue;
        if ((keyword === "each" || keyword === "every") && middleWords.some((word) => EACH_TIME_WORDS.has(word)))
            continue;
        const lastMiddle = middleWords[middleWords.length - 1] ?? "";
        if (lastMiddle && (nounLooksPlural(lastMiddle) || PLURAL_OR_AMBIGUOUS_SUBJECTS.has(lastMiddle) || AMBIGUOUS_NUMBER_NOUNS.test(lastMiddle)))
            continue;
        // A bare "either"/"neither" before a verb is an imperative or correlative
        // conjunction ("either change the settings or leave", "neither confirm
        // nor deny"), not a pronoun subject. With an "of" phrase or a noun
        // between ("either of them change", "either option change") the pronoun
        // reading is clear and the rule still fires.
        if ((keyword === "either" || keyword === "neither") && middleWords.length === 0 && !ofPhrase)
            continue;
        const tailWords = (contextBefore(text, match.index ?? 0).toLocaleLowerCase().match(/[\p{L}']+/gu) ?? []).slice(-3);
        if (tailWords.some((word) => MANDATIVE_GOVERNORS.has(word) || MANDATIVE_NOUNS.has(word) || MANDATIVE_GOVERNORS.has(toBaseVerbForm(word) ?? "")))
            continue;
        const verbStart = (match.index ?? 0) + (match[0]?.lastIndexOf(verb) ?? 0);
        if (verbLower === "were" && inHypotheticalClause(text, verbStart))
            continue;
        if (keyword === "each" && middleWords.length === 0 && !ofPhrase && EACH_BASE_VERBS.has(verbLower)) {
            const follower = nextWordAfter((match.index ?? 0) + match[0].length);
            if (!EACH_OBJECT_FOLLOWERS.has(follower))
                continue;
        }
        const fixed = EACH_TO_SINGULAR[verbLower] ?? toThirdSingular(verbLower);
        pushIssue(issues, makeIssue("grammar-subject-verb-agreement", verbStart, verbStart + verb.length, verb, preserveCase(verb, fixed), "grammar", "high", "Check subject–verb agreement", "The verb should agree with the subject in number.", 0.9, preferences));
    }
    // Determiner–noun number agreement in three shapes: demonstratives with
    // kind/sort/type ("these kind" -> "these kinds", "this kinds" ->
    // "this kind"), "a" with a plural-only noun ("a phenomena" ->
    // "a phenomenon"), and "one of the" with a singular ("one of the
    // reason" -> "reasons"). Each map is closed, so correct pairings never
    // match.
    for (const match of text.matchAll(/\b(these|those|this|that)\s+(kind|sort|type|kinds|sorts|types)\s+of\b/giu)) {
        const demonstrative = (match[1] ?? "").toLocaleLowerCase();
        const noun = match[2] ?? "";
        const nounLower = noun.toLocaleLowerCase();
        const pluralDemonstrative = demonstrative === "these" || demonstrative === "those";
        const pluralNoun = nounLower.endsWith("s");
        if (pluralDemonstrative === pluralNoun)
            continue;
        const fixed = pluralDemonstrative ? `${nounLower}s` : nounLower.slice(0, -1);
        const start = (match.index ?? 0) + (match[0]?.lastIndexOf(noun) ?? 0);
        pushIssue(issues, makeIssue("grammar-determiner-agreement", start, start + noun.length, noun, preserveCase(noun, fixed), "grammar", "high", "Check determiner–noun agreement", `“${demonstrative}” needs the ${pluralDemonstrative ? "plural" : "singular"} (“${pluralDemonstrative ? "these kinds" : "this kind"} of …”).`, 0.9, preferences));
    }
    const PLURAL_ONLY_TO_SINGULAR = {
        phenomena: "phenomenon", criteria: "criterion", theses: "thesis",
        analyses: "analysis", hypotheses: "hypothesis", parentheses: "parenthesis",
        strata: "stratum", oases: "oasis",
    };
    for (const match of text.matchAll(/\b(a|an)\s+(phenomena|criteria|theses|analyses|hypotheses|parentheses|strata|oases)\b/giu)) {
        const noun = match[2] ?? "";
        const fixed = PLURAL_ONLY_TO_SINGULAR[noun.toLocaleLowerCase()] ?? noun;
        const start = (match.index ?? 0) + (match[0]?.lastIndexOf(noun) ?? 0);
        pushIssue(issues, makeIssue("grammar-determiner-agreement", start, start + noun.length, noun, preserveCase(noun, fixed), "grammar", "high", "Check determiner–noun agreement", `“A” takes the singular (“a ${fixed.toLocaleLowerCase()}”), not the plural.`, 0.9, preferences));
    }
    const ONE_OF_THE_TO_PLURAL = {
        reason: "reasons", problem: "problems", issue: "issues", thing: "things",
        way: "ways", day: "days", week: "weeks", month: "months", year: "years",
        man: "men", woman: "women", child: "children", mistake: "mistakes",
        factor: "factors", cause: "causes", feature: "features", benefit: "benefits",
        risk: "risks", challenge: "challenges", question: "questions",
        book: "books", film: "films", song: "songs", student: "students",
        member: "members", employee: "employees", customer: "customers",
        company: "companies", city: "cities", country: "countries", place: "places",
        time: "times", part: "parts", aspect: "aspects",
    };
    for (const match of text.matchAll(/\bone\s+of\s+the\s+(reason|problem|issue|thing|way|day|week|month|year|man|woman|child|mistake|factor|cause|feature|benefit|risk|challenge|question|book|film|song|student|member|employee|customer|company|city|country|place|time|part|aspect)\b/giu)) {
        const noun = match[1] ?? "";
        const fixed = ONE_OF_THE_TO_PLURAL[noun.toLocaleLowerCase()] ?? noun;
        const start = (match.index ?? 0) + (match[0]?.lastIndexOf(noun) ?? 0);
        pushIssue(issues, makeIssue("grammar-determiner-agreement", start, start + noun.length, noun, preserveCase(noun, fixed), "grammar", "high", "Check determiner–noun agreement", `After “one of the”, use the plural (“one of the ${fixed.toLocaleLowerCase()}”).`, 0.9, preferences));
    }
    // In a caseless draft the writer has abandoned standard register along
    // with capitals ("me and jake left"), so correcting pronoun case there
    // corrects the voice, not the writing — the same doctrine that keeps
    // comma splices and your/its out of such drafts. The whom fix follows
    // the same rule.
    const registerVoiceFixesSkip = isUncasedDraft(text);
    // Formal "whom" after a preposition ("the person to who I spoke" ->
    // "whom"). A following apostrophe ("who's", "who'd") is never this
    // construction.
    for (const match of scanText(/\b(to|for|with|by|from|of|about|on|upon|against|among|between|without|toward|towards|under|over)\s+(who)\b(?!['’])/giu, present.has("who"))) {
        if (registerVoiceFixesSkip)
            break;
        const who = match[2] ?? "";
        const start = (match.index ?? 0) + (match[0]?.lastIndexOf(who) ?? 0);
        pushIssue(issues, makeIssue("grammar-object-pronoun", start, start + who.length, who, preserveCase(who, "whom"), "grammar", "high", "Check the pronoun case", "After a preposition, use “whom” (“to whom I spoke”) in formal writing, not “who”.", 0.88, preferences));
    }
    // The subject mirror of the between-you-and-I rule: "John and me went"
    // and clause-initial "Me and John went" take "I", as does the
    // hypercorrect "John and myself attended". Prepositional objects ("for
    // John and me, yesterday was hard") and transitive governors ("tell John
    // and me lies") are skipped by checking what stands before the name; a
    // verb must follow the pronoun, otherwise the phrase is a fragment.
    const SUBJECT_PRONOUN_GOVERNORS = new Set([
        ...TRANSITIVE_GOVERNORS, "tell", "told", "show", "showed", "teach",
        "taught", "offer", "offered", "promise", "promised", "pay", "paid",
        "wish", "grant", "granted",
    ]);
    const subjectNameIsGoverned = (nameStart) => {
        if (isPrepositionalObject(text, nameStart))
            return true;
        const previousRaw = /([\p{L}']+)\s*$/u.exec(contextBefore(text, nameStart))?.[1] ?? "";
        const previous = previousRaw.toLocaleLowerCase();
        if (!previous)
            return false;
        if (SUBJECT_SLOT_AUX.has(previous) || SUBJECT_PRONOUN_GOVERNORS.has(previous))
            return true;
        if (/(ed|ing)$/u.test(previous))
            return true;
        return verbLike(previous) && !nounLooksPlural(previous);
    };
    const followsVerb = (position) => {
        const next = nextWordAfter(position);
        return SUBJECT_SLOT_AUX.has(next) || verbLike(next) || IRREGULAR_PAST_VERBS.has(next);
    };
    for (const match of scanText(/\b([\p{L}][\p{L}'’-]*)\s+and\s+(me)\b/giu, present.has("me"))) {
        if (registerVoiceFixesSkip)
            break;
        const name = match[1] ?? "";
        const me = match[2] ?? "";
        const nameStart = (match.index ?? 0) + (match[0]?.indexOf(name) ?? 0);
        if (subjectNameIsGoverned(nameStart))
            continue;
        if (!followsVerb((match.index ?? 0) + match[0].length))
            continue;
        const meStart = (match.index ?? 0) + (match[0]?.lastIndexOf(me) ?? 0);
        pushIssue(issues, makeIssue("grammar-subject-pronoun", meStart, meStart + me.length, me, "I", "grammar", "high", "Check the pronoun case", `Use “I” as part of the subject (“${name} and I”), not “me”.`, 0.9, preferences));
    }
    for (const match of text.matchAll(/(^|[.!?…;:\n]\s*|[—–-]\s*)(me)\s+and\s+([\p{L}][\p{L}'’-]*)/giu)) {
        if (registerVoiceFixesSkip)
            break;
        const prefix = match[1] ?? "";
        const meStart = (match.index ?? 0) + prefix.length;
        const name = match[3] ?? "";
        const phraseEnd = (match.index ?? 0) + match[0].length;
        if (!followsVerb(phraseEnd) && !reflexiveFollowedByVerb(text, phraseEnd))
            continue;
        const original = text.slice(meStart, phraseEnd);
        pushIssue(issues, makeIssue("grammar-subject-pronoun", meStart, phraseEnd, original, `${name} and I`, "grammar", "high", "Check the pronoun case", `Start with “${name} and I” as the subject, not “me”.`, 0.9, preferences));
    }
    for (const match of scanText(/\b([\p{L}][\p{L}'’-]*)\s+and\s+(myself)\b/giu, present.has("myself"))) {
        if (registerVoiceFixesSkip)
            break;
        const nameStart = (match.index ?? 0) + (match[0]?.indexOf(match[1] ?? "") ?? 0);
        if (subjectNameIsGoverned(nameStart))
            continue;
        const myself = match[2] ?? "";
        const myselfStart = (match.index ?? 0) + (match[0]?.lastIndexOf(myself) ?? 0);
        if (!followsVerb(myselfStart + myself.length) && !reflexiveFollowedByVerb(text, myselfStart + myself.length))
            continue;
        pushIssue(issues, makeIssue("grammar-subject-pronoun", myselfStart, myselfStart + myself.length, myself, "I", "grammar", "high", "Check the pronoun case", `“Myself” needs its antecedent (“I myself”); as part of the subject, use “I”.`, 0.9, preferences));
    }
    for (const match of text.matchAll(/(^|[.!?…;:\n]\s*|[—–-]\s*)(myself)\s+and\s+([\p{L}][\p{L}'’-]*)/giu)) {
        if (registerVoiceFixesSkip)
            break;
        const prefix = match[1] ?? "";
        const myselfStart = (match.index ?? 0) + prefix.length;
        const name = match[3] ?? "";
        const phraseEnd = (match.index ?? 0) + match[0].length;
        if (!followsVerb(phraseEnd) && !reflexiveFollowedByVerb(text, phraseEnd))
            continue;
        const original = text.slice(myselfStart, phraseEnd);
        pushIssue(issues, makeIssue("grammar-subject-pronoun", myselfStart, phraseEnd, original, `${name} and I`, "grammar", "high", "Check the pronoun case", `Start with “${name} and I” as the subject, not “myself”.`, 0.9, preferences));
    }
    // Redundant prepositions: "off of", "inside of", "outside of", and
    // "where is the station at". The where-pattern needs a verb in the
    // clause ("where the party at" is a different register, left alone) and
    // skips the idiom "where it's at". The removed space must be a plain
    // space, never a line break, so lines never join.
    for (const match of text.matchAll(/\b(off|inside|outside)\s+(of)\b/giu)) {
        const word = (match[1] ?? "").toLocaleLowerCase();
        const of = match[2] ?? "";
        const ofStart = (match.index ?? 0) + (match[0]?.lastIndexOf(of) ?? 0);
        if (text[ofStart - 1] !== " ")
            continue;
        pushIssue(issues, makeIssue("grammar-redundant-preposition", ofStart - 1, ofStart + of.length, text.slice(ofStart - 1, ofStart + of.length), "", "grammar", "high", "Remove the redundant word", `“Of” adds nothing after “${word}” (“${word} the table”, not “${word} of the table”).`, 0.88, preferences));
    }
    for (const match of text.matchAll(/\b[Ww]here\b([^?.!\n]{0,80}?)\s+(at)(?=\s*[?.!])/gu)) {
        const clause = match[1] ?? "";
        if (!/\b(is|are|was|were|be|been|do|does|did|have|has|had|can|could|will|would|shall|should|may|might|must)\b/i.test(clause))
            continue;
        if (/(?:it's|it\s+is)\s*$/i.test(clause))
            continue;
        const at = match[2] ?? "";
        const atStart = (match.index ?? 0) + (match[0]?.lastIndexOf(at) ?? 0);
        if (text[atStart - 1] !== " ")
            continue;
        pushIssue(issues, makeIssue("grammar-redundant-preposition", atStart - 1, atStart + at.length, text.slice(atStart - 1, atStart + at.length), "", "grammar", "high", "Remove the redundant word", `In “where” questions the “at” adds nothing (“Where is the station?”).`, 0.88, preferences));
    }
    // "The reason is because" doubles the explanation: reason already says
    // why, so the clause takes "that".
    for (const match of text.matchAll(/\breasons?\s+(is|are|was|were)\s+(because)\b/giu)) {
        const because = match[2] ?? "";
        const start = (match.index ?? 0) + (match[0]?.lastIndexOf(because) ?? 0);
        pushIssue(issues, makeIssue("grammar-reason-is-because", start, start + because.length, because, preserveCase(because, "that"), "grammar", "high", "Check the sentence structure", `Use “that” after “the reason is” (“the reason is that …”), not “because”.`, 0.88, preferences));
    }
    // Possessive pronouns never take an apostrophe ("its'" -> "its"). A
    // word that directly follows an opening quote ('its') is quoted speech —
    // writers quote a word to discuss it — not a typo, so it is left alone.
    // A genuine typo never abuts an opening quote.
    const POSSESSIVE_NO_APOSTROPHE = {
        "its'": "its", "your's": "yours", "our's": "ours", "their's": "theirs", "her's": "hers",
    };
    const QUOTE_CHARS = new Set(["'", "’", '"', "“", "”", "‘", "«", "»"]);
    for (const match of text.matchAll(/\b(its'|your's|our's|their's|her's)(?![\p{L}])/giu)) {
        const original = match[1] ?? "";
        const start = (match.index ?? 0) + (match[0]?.indexOf(original) ?? 0);
        const previousChar = text[start - 1] ?? "";
        if (QUOTE_CHARS.has(previousChar))
            continue;
        const fixed = POSSESSIVE_NO_APOSTROPHE[original.toLocaleLowerCase()] ?? original;
        pushIssue(issues, makeIssue("grammar-possessive-apostrophe", start, start + original.length, original, preserveCase(original, fixed), "grammar", "high", "Check the apostrophe", `Possessive pronouns never take an apostrophe (“${fixed.toLocaleLowerCase()}”, not “${original.toLocaleLowerCase()}”).`, 0.95, preferences));
    }
    // Countable nouns take "fewer"/"many"/"number", not "less"/
    // "much"/"amount". The noun list is closed, mass nouns never match, and
    // the idiomatic frames ("less than five", "one less thing", "much
    // less", "a less ...") are skipped.
    const COUNTABLE_PLURALS = ["people", "children", "men", "women", "cars", "mistakes", "errors", "problems", "issues", "options", "choices", "things", "items", "cases", "members", "workers", "students", "pupils", "patients", "customers", "clients", "guests", "visitors", "words", "pages", "minutes", "hours", "days", "weeks", "months", "years", "deaths", "injuries", "accidents", "crimes", "jobs", "houses", "homes", "shops", "stores", "schools", "hospitals", "dogs", "cats", "birds", "trees", "flowers", "books", "films", "songs", "girls", "boys"];
    const COUNTABLE_PATTERN = COUNTABLE_PLURALS.join("|");
    for (const match of text.matchAll(new RegExp(`\\b(less)\\s+(${COUNTABLE_PATTERN})\\b`, "giu"))) {
        const less = match[1] ?? "";
        const before = contextBefore(text, match.index ?? 0);
        if (/\b(?:one|much|a|an)\s+$/i.test(before))
            continue;
        const afterLess = /^\s*([\p{L}']+)/u.exec(text.slice((match.index ?? 0) + less.length))?.[1]?.toLocaleLowerCase() ?? "";
        if (afterLess === "than" || afterLess === "of")
            continue;
        pushIssue(issues, makeIssue("grammar-fewer-less", match.index ?? 0, (match.index ?? 0) + less.length, less, preserveCase(less, "fewer"), "grammar", "high", "Check less vs fewer", `Use “fewer” with countable nouns (“fewer ${match[2]?.toLocaleLowerCase() ?? "items"}”); “less” is for uncountable amounts (“less money”).`, 0.9, preferences));
    }
    for (const match of text.matchAll(new RegExp(`\\b(amount)\\s+of\\s+(${COUNTABLE_PATTERN})\\b`, "giu"))) {
        const amount = match[1] ?? "";
        pushIssue(issues, makeIssue("grammar-amount-number", match.index ?? 0, (match.index ?? 0) + amount.length, amount, preserveCase(amount, "number"), "grammar", "high", "Check amount vs number", `Use “number” with countable nouns (“number of ${match[2]?.toLocaleLowerCase() ?? "items"}”); “amount” is for uncountables (“amount of money”).`, 0.9, preferences));
    }
    for (const match of text.matchAll(new RegExp(`\\b(much)\\s+(of\\s+)?(${COUNTABLE_PATTERN})\\b`, "giu"))) {
        const much = match[1] ?? "";
        const ofPart = match[2] ?? "";
        if (/\b(a|an)\b/i.test(ofPart))
            continue;
        pushIssue(issues, makeIssue("grammar-many-much", match.index ?? 0, (match.index ?? 0) + much.length, much, preserveCase(much, "many"), "grammar", "high", "Check much vs many", `Use “many” with countable nouns (“many ${(match[3] ?? "items").toLocaleLowerCase()}”); “much” is for uncountables (“much time”).`, 0.9, preferences));
    }
    const UNCOUNTABLE_TO_SINGULAR = {
        informations: "information", advices: "advice", furnitures: "furniture", equipments: "equipment", luggages: "luggage",
    };
    for (const match of text.matchAll(/\b(many)\s+(informations|advices|furnitures|equipments|luggages)\b/giu)) {
        const many = match[1] ?? "";
        const noun = match[2] ?? "";
        const singular = UNCOUNTABLE_TO_SINGULAR[noun.toLocaleLowerCase()] ?? noun;
        pushIssue(issues, makeIssue("grammar-many-much", match.index ?? 0, (match.index ?? 0) + match[0].length, match[0], `${preserveCase(many, "much")} ${preserveCase(noun, singular)}`, "grammar", "high", "Check much vs many", `“${singular}” is uncountable: “much ${singular}”, not “many ${noun.toLocaleLowerCase()}”.`, 0.9, preferences));
    }
    const trimmed = text.trim();
    const lastSentence = document.sentences[document.sentences.length - 1];
    const lastToken = document.tokens[document.tokens.length - 1];
    // A message with no letter case has no convention for terminal stops either,
    // and its last line is usually a sign-off rather than a forgotten full stop.
    const uncased = isUncasedDraft(text);
    if (!uncased && trimmed && lastSentence && lastToken && lastSentence.tokens.length >= 4 && /[\p{L}\p{N})\]]$/u.test(trimmed) && /\s/u.test(lastSentence.text)) {
        const lastLower = lastToken.lower.split(/[’']/u)[0];
        const hasVerb = VERB_HINTS.has(lastLower) || lastSentence.tokens.some((token) => /(?:ed|ing|s)$/u.test(token.lower));
        if (hasVerb)
            pushIssue(issues, makeIssue("punctuation-missing-terminal", lastToken.start, lastToken.end, lastToken.value, `${lastToken.value}.`, "punctuation", "low", "Add terminal punctuation", "A complete sentence usually ends with punctuation.", 0.82, preferences));
    }
    return issues;
}
function findPunctuation(text, preferences) {
    const issues = [];
    for (const match of text.matchAll(/ {2,}/g)) {
        const start = match.index ?? 0;
        // Leading spaces on a line are indentation, not a stray double space:
        // nested list items and indented code are both written that way on purpose.
        const lineStart = text.lastIndexOf("\n", start - 1) + 1;
        if (!text.slice(lineStart, start).trim())
            continue;
        pushIssue(issues, makeIssue("punctuation-extra-space", start, start + match[0].length, match[0], " ", "punctuation", "low", "Extra space", "A single space keeps the document’s rhythm consistent.", 0.99, preferences));
    }
    // Anchored to a preceding non-space. Unanchored, `\s+` consumed a whole run of
    // whitespace and then gave it back one character at a time looking for a
    // punctuation mark that was not there, at every start position in the run —
    // roughly 1.5s on a 16 KB run of newlines, on the keystroke path. The
    // lookbehind makes the run only start where a word has just ended.
    for (const match of text.matchAll(/(?<=\S)\s+([,.;!?])/g)) {
        const start = match.index ?? 0;
        pushIssue(issues, makeIssue("punctuation-space-before", start, start + match[0].length, match[0], match[1] ?? "", "punctuation", "medium", "Space before punctuation", "Punctuation sits directly after the word before it.", 0.99, preferences));
    }
    for (const match of text.matchAll(/([!?.,])\1+/g)) {
        const start = match.index ?? 0;
        pushIssue(issues, makeIssue("punctuation-repeated", start, start + match[0].length, match[0], match[1] ?? "", "punctuation", "low", "Repeated punctuation", "One punctuation mark is enough unless the style intentionally calls for emphasis.", 0.98, preferences));
    }
    if (preferences.oxfordComma) {
        for (const match of text.matchAll(/\b([\p{L}]+,\s+[\p{L}]+)\s+(and|or)\s+([\p{L}]+)\b/giu)) {
            const conjunction = match[2] ?? "and";
            const conjunctionIndex = (match.index ?? 0) + match[0].lastIndexOf(` ${conjunction} `) + 1;
            pushIssue(issues, makeIssue("punctuation-oxford-comma", conjunctionIndex, conjunctionIndex + conjunction.length + 1, ` ${conjunction}`, `, ${conjunction}`, "punctuation", "low", "Consider the Oxford comma", "Your style profile prefers a comma before the final conjunction in a list.", 0.72, preferences));
        }
    }
    return issues;
}
/**
 * Words whose full stop does not end a sentence.
 *
 * The abbreviation list and dotted-abbreviation check live in parser.ts so the
 * sentence splitter, the capitalisation rule and the fragment rule agree about
 * where a sentence ends.
 */
function endsWithAbbreviation(text, stopIndex) {
    let start = stopIndex;
    while (start > 0 && /[\p{L}.]/u.test(text[start - 1]))
        start -= 1;
    return isAbbreviationWord(text.slice(start, stopIndex));
}
function findCapitalization(text, preferences) {
    const issues = [];
    // Uncased drafts get no capitalisation advice at all: see isUncasedDraft.
    if (isUncasedDraft(text))
        return issues;
    for (const match of text.matchAll(/(^|[.!?]\s+)([a-z])/g)) {
        const prefix = match[1] ?? "";
        const start = (match.index ?? 0) + prefix.length;
        // "Mr. smith" and "etc. the rest" are correct as written. A full stop that
        // closes a known abbreviation is not a sentence boundary, and neither is
        // the very start of a draft that opens with one.
        const precededByAbbreviation = prefix && (match.index ?? 0) > 0 && endsWithAbbreviation(text, (match.index ?? 0) + prefix.length - 2);
        const opensWithAbbreviation = isAbbreviationWord(/^[\p{L}.]+/u.exec(text.slice(start))?.[0] ?? "");
        if (precededByAbbreviation || opensWithAbbreviation)
            continue;
        const original = match[2] ?? "";
        pushIssue(issues, makeIssue("capitalization-sentence-start", start, start + 1, original, original.toUpperCase(), "capitalization", "medium", "Start with a capital letter", "A new sentence usually begins with a capital letter, which makes the structure easier to scan.", 0.99, preferences));
    }
    for (const match of text.matchAll(/(^|[\s([{])i(?=[\s,.;!?)]|$)/g)) {
        const start = (match.index ?? 0) + (match[1]?.length ?? 0);
        // "i.e." is an abbreviation, not the first-person pronoun; the lookahead
        // after the "i" sees its full stop and used to rewrite it to "I.e.".
        if (text.slice(start, start + 3).toLowerCase() === "i.e" && !/[\p{L}]/u.test(text[start + 3] ?? ""))
            continue;
        pushIssue(issues, makeIssue("capitalization-pronoun-i", start, start + 1, "i", "I", "capitalization", "high", "Capitalise the pronoun I", "The first-person pronoun is conventionally capitalised in English.", 0.99, preferences));
    }
    return issues;
}
/**
 * Words whose immediate repetition is correct English.
 *
 * - "had" forms the perfect construction: she *had had* enough.
 * - Intensifiers are routinely doubled for emphasis.
 * - Reduplicatives are ordinary spoken English.
 */
const IDIOMATIC_DOUBLED_WORDS = new Set([
    "had", "very", "really", "quite", "just", "so", "much", "such", "well",
    "far", "long", "many", "no", "yes", "bye", "boo", "hush", "tut", "hullo",
    "goody", "night", "gee", "ahem",
]);
/**
 * A pair of single letters joined by a full stop inside a dotted initialism
 * ("B.B.C.", "A.A."). The tokenizer splits on full stops, so the two Bs in
 * "B.B.C." look like an adjacent repeated word; the dot between them marks
 * the pair as part of the initialism rather than a doubled word.
 */
function isDottedInitialismPair(text, previous, current) {
    return previous.value.length === 1
        && current.value.length === 1
        && text.slice(previous.end, current.start) === ".";
}
function findRepeatedWordsAndPhrases(text, preferences, document = parseDocument(text)) {
    const issues = [];
    const tokens = document.tokens;
    for (let index = 1; index < tokens.length; index += 1) {
        const previous = tokens[index - 1];
        const current = tokens[index];
        if (previous.lower !== current.lower)
            continue;
        // Only a word doubled inside the same sentence is a slip. A word that ends
        // one sentence and opens the next ("protects its brand. Brand loyalty")
        // or sits across a line break is ordinary prose, not a repeated word.
        if (!/^[^\S\r\n]+$/u.test(text.slice(previous.end, current.start)))
            continue;
        if (isDottedInitialismPair(text, previous, current))
            continue;
        // Some doubled words are correct English. "She had had enough" is the
        // perfect construction, "very very cold" is deliberate emphasis, and "bye
        // bye" is a reduplicative. Reporting them costs the writer's trust in the
        // rule that catches a genuine "the the".
        if (IDIOMATIC_DOUBLED_WORDS.has(previous.lower))
            continue;
        pushIssue(issues, makeIssue("repetition-adjacent-word", previous.start, current.end, text.slice(previous.start, current.end), previous.value, "repetition", "medium", "Repeated word", "This word appears twice in a row. Removing the repeat keeps the sentence moving.", 0.99, preferences));
    }
    for (let index = 0; index + 3 < tokens.length; index += 1) {
        // Compare the two bigrams by their tokens directly. Slicing four tokens
        // per position allocated two short arrays for every word in the draft —
        // on a long document that is hundreds of thousands of throwaway arrays
        // before a single finding is reported.
        const first = tokens[index];
        const second = tokens[index + 1];
        const third = tokens[index + 2];
        const fourth = tokens[index + 3];
        if (first.lower !== third.lower || second.lower !== fourth.lower)
            continue;
        // A bigram repeated across a sentence boundary or punctuation is not a
        // back-to-back repeated phrase ("the report. The report was long").
        if (!/^[^\S\r\n]+$/u.test(text.slice(second.end, third.start)))
            continue;
        pushIssue(issues, makeIssue("repetition-repeated-phrase", first.start, fourth.end, text.slice(first.start, fourth.end), text.slice(first.start, second.end), "repetition", "medium", "Repeated phrase", "This short phrase is repeated back-to-back. Keep it once unless the repetition is deliberate.", 0.98, preferences));
    }
    const openings = new Map();
    for (const sentence of document.sentences) {
        const opening = sentence.tokens.slice(0, 2).map((token) => token.lower).join(" ");
        if (!opening || opening.length < 4)
            continue;
        const existing = openings.get(opening);
        if (existing && sentence.start - existing.end < 600) {
            const end = Math.min(sentence.end, sentence.start + sentence.tokens.slice(0, 2).reduce((total, token) => total + token.value.length, 0) + 1);
            pushIssue(issues, makeIssue("repetition-sentence-opening", sentence.start, end, text.slice(sentence.start, end), "", "repetition", "low", "Vary the sentence opening", "Several nearby sentences start the same way. Varying the openings can improve rhythm.", 0.76, preferences));
        }
        else {
            openings.set(opening, sentence);
        }
    }
    return issues;
}
function findStyleIssues(text, preferences, document = parseDocument(text), goals) {
    const issues = [];
    for (const [phrase, replacement] of WORDINESS) {
        const pattern = new RegExp(`\\b${phrase.replace(/ /g, "\\s+")}\\b`, "gi");
        for (const match of text.matchAll(pattern)) {
            const start = match.index ?? 0;
            pushIssue(issues, makeIssue(`wordiness-${phrase.replace(/ /g, "-")}`, start, start + match[0].length, match[0], preserveCase(match[0], replacement), "conciseness", "low", "Tighten this phrase", `“${phrase}” can usually be expressed more directly as “${replacement}”.`, 0.9, preferences));
        }
    }
    for (const [phrase, replacement] of CLICHES) {
        const pattern = new RegExp(`\\b${phrase.replace(/ /g, "\\s+")}\\b`, "gi");
        for (const match of text.matchAll(pattern)) {
            const start = match.index ?? 0;
            pushIssue(issues, makeIssue(`style-cliche-${phrase.replace(/ /g, "-")}`, start, start + match[0].length, match[0], replacement, "word choice", "low", "Possible cliché", "This familiar phrase may be less precise than a concrete alternative.", 0.72, preferences));
        }
    }
    for (const token of document.tokens) {
        if (FILLER_WORDS.has(token.lower))
            pushIssue(issues, makeIssue("conciseness-filler", token.start, token.end, token.value, "", "conciseness", "low", "Possible filler word", "Remove it if the sentence keeps its meaning without it.", 0.8, preferences));
        if (VAGUE_WORDS.has(token.lower))
            pushIssue(issues, makeIssue("clarity-vague-word", token.start, token.end, token.value, "", "clarity", "low", "Vague wording", "A more specific noun may help the reader understand exactly what you mean.", 0.68, preferences));
        if (INTENSIFIERS.has(token.lower))
            pushIssue(issues, makeIssue("style-intensifier", token.start, token.end, token.value, "", "tone", "low", "Check the intensifier", "This intensifier may add emphasis without adding much meaning.", 0.72, preferences));
    }
    // Per-document swaps win over the global style guide: a "login" entry in
    // the document's own map replaces the global one instead of firing
    // alongside it, so one word never produces two competing suggestions.
    // Matching stays case-insensitive, mirroring the regex below.
    const documentSwaps = goals?.preferredReplacements ?? {};
    const documentFroms = new Set(Object.keys(documentSwaps).map((from) => from.toLocaleLowerCase()));
    const entries = [];
    for (const [blocked, preferred] of Object.entries(documentSwaps)) {
        if (!blocked || !preferred)
            continue;
        entries.push({ blocked, preferred, documentScoped: true });
    }
    for (const [blocked, preferred] of Object.entries(preferences.preferredTerminology)) {
        if (!blocked || !preferred)
            continue;
        if (documentFroms.has(blocked.toLocaleLowerCase()))
            continue;
        entries.push({ blocked, preferred, documentScoped: false });
    }
    for (const { blocked, preferred, documentScoped } of entries) {
        const pattern = new RegExp(`\\b${blocked.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "gi");
        for (const match of text.matchAll(pattern)) {
            const start = match.index ?? 0;
            pushIssue(issues, makeIssue("consistency-preferred-term", start, start + match[0].length, match[0], preserveCase(match[0], preferred), "consistency", "medium", "Use your preferred term", documentScoped
                ? `This document prefers “${preferred}” — its own wording overrules the global style guide.`
                : `Your style guide prefers “${preferred}” for consistent terminology.`, 0.95, preferences));
        }
    }
    if (!preferences.allowContractions) {
        for (const token of document.tokens) {
            const replacement = expandContraction(token.value, text.slice(token.end, token.end + 80));
            if (replacement)
                pushIssue(issues, makeIssue("style-contractions", token.start, token.end, token.value, replacement, "formality", "low", "Avoid contractions", "Your style profile prefers a more formal register.", 0.9, preferences));
        }
    }
    return issues;
}
/**
 * Glue words: the words that hold a sentence together but carry almost none of
 * its meaning. Articles, prepositions, conjunctions, pronouns and copulas.
 *
 * ProWritingAid calls a sentence made mostly of these a "sticky sentence". The
 * concept is worth having here because it catches a failure the other rules
 * miss: a sentence can be grammatically correct, within the length limit, and
 * still be hard to read because it is mostly connective tissue. Neither
 * structure-long-sentence nor wordiness fires on
 *   "The fact of the matter is that the implementation of the system in the
 *    context of the organisation will be the subject of a review by the
 *    committee."
 * — every word in it is doing a grammatical job and none of them is a filler
 * word. The reader still cannot tell what happened.
 *
 * Matched on lowercased tokens, so a capitalised pronoun ("They agreed") and a
 * sentence-initial "The" count the same way.
 */
const GLUE_WORDS = new Set([
    "a", "an", "the", "of", "to", "in", "on", "at", "by", "for", "with", "from", "as", "into", "onto", "over", "under",
    "about", "between", "through", "during", "before", "after", "above", "below", "up", "down", "out", "off", "than",
    "and", "or", "but", "nor", "so", "yet", "if", "then", "because", "although", "though", "while", "whereas", "unless",
    "that", "this", "these", "those", "which", "who", "whom", "whose", "what", "when", "where", "whether",
    "it", "its", "itself", "there", "here", "he", "she", "they", "we", "you", "i",
    "his", "her", "their", "our", "your", "my", "him", "them", "us", "me",
    "is", "are", "was", "were", "be", "been", "being", "am", "do", "does", "did", "have", "has", "had", "will", "would", "can", "could", "shall", "should", "may", "might", "must",
]);
/**
 * Share of glue words above which a sentence is reported.
 *
 * Calibrated against this repository's corpora rather than copied. Measured on
 * the 82 sentences of 12+ words in evaluation/clean-prose.json: the median sits
 * at 42% glue words, the 90th percentile at 50%, and the maximum anywhere in the
 * clean set is 53%. Genuinely dense prose (the example in the doc comment above)
 * measures 68%. A 55% threshold therefore separates the two with no clean-prose
 * false positives while still catching the real thing.
 *
 * ProWritingAid uses 40% for the same concept, which on this corpus would flag
 * 52 correct sentences out of 170 — including "The paper explains the method,
 * the evidence, and the reason for each choice." Ordinary English is more
 * glue-heavy than 40% suggests, so that number does not transfer.
 *
 * ProWritingAid uses 40% for the same concept, which on this corpus would flag
 * 52 correct sentences out of 170 — including "The paper explains the method,
 * the evidence, and the reason for each choice." Ordinary English is more
 * glue-heavy than 40% suggests, so that number does not transfer.
 *
 * The ratio alone cannot separate clear from dense: evaluation/corpus.json
 * holds two correct 15-word sentences at 67% glue ("We can send the draft
 * when you are ready, and we can review it together" in general and casual
 * voice) while the motivating dense example measures 68% — no threshold
 * fits between them without knife-edge overfitting. What separates them is
 * length: connective tissue the reader must hold across 30 words is a
 * burden; the same share across 15 words parses fine. So the ratio test
 * applies from 20 words up (the FPs sit at 15, the dense example at 30),
 * and shorter sentences are exempt entirely — at that length the ratio is
 * noise, because "It was good" is 50% glue and perfectly clear.
 */
const STICKY_SENTENCE_RATIO = 0.55;
const STICKY_SENTENCE_MIN_WORDS = 20;
/**
 * Sentences made mostly of connecting words.
 *
 * This is the one detection in the engine that measures composition rather than
 * any single fault, which is why it is kept deterministic and threshold-based:
 * the same sentence always produces the same finding, and the writer can see
 * exactly what percentage triggered it.
 */
function findStickySentences(document, preferences) {
    const issues = [];
    for (const sentence of document.sentences) {
        if (sentence.tokens.length < STICKY_SENTENCE_MIN_WORDS)
            continue;
        const glue = sentence.tokens.filter((token) => GLUE_WORDS.has(token.lower)).length;
        const ratio = glue / sentence.tokens.length;
        if (ratio <= STICKY_SENTENCE_RATIO)
            continue;
        // Severity rises with the ratio so a 70%-glue sentence outranks one at 42%,
        // and only the striking instances are worth interrupting the writer for.
        const severe = ratio >= 0.6;
        const percent = Math.round(ratio * 100);
        pushIssue(issues, makeIssue("structure-sticky-sentence", sentence.start, sentence.end, sentence.text, "", "readability", severe ? "medium" : "low", "Dense with connecting words", `${percent}% of this sentence's ${sentence.tokens.length} words are connecting words (of, the, that, is…), which leaves little room for the actual content. Look for a noun you could name directly — "the implementation of the system" is usually just "the system". Keep it if the wording is doing deliberate work.`, severe ? 0.72 : 0.62, preferences));
    }
    return issues;
}
function findStructureIssues(text, preferences, document = parseDocument(text)) {
    // Stative adjectives that end in -ed.
    //
    // The `-ed` alternative in the passive pattern below matched "are red",
    // "was tired", "naked", "sacred", "beloved" and "wicked" — ordinary prose,
    // reported as passive constructions. The pattern's -en guard covers "are
    // often"; this covers the same mistake in its -ed form.
    const staticEdAdjectives = " red tired naked sacred beloved aged wicked learned crooked jagged ragged blessed cursed diseased supposed used pleased prepared concerned involved married unmarried talented gifted limited unlimited reserved content confident silent violent ";
    const issues = [];
    const sentences = document.sentences;
    const sentenceLimit = preferences.preferredSentenceLength === "short" ? 22 : preferences.preferredSentenceLength === "long" ? 45 : 32;
    for (const sentence of sentences) {
        if (sentence.tokens.length > sentenceLimit) {
            pushIssue(issues, makeIssue("structure-long-sentence", sentence.start, sentence.end, sentence.text, "", "sentence structure", "low", "Long sentence", `This sentence has ${sentence.tokens.length} words. Consider splitting it if the ideas compete for attention.`, 0.84, preferences));
        }
        const hasVerb = sentence.tokens.some((token) => {
            const base = token.lower.split(/[’']/u)[0];
            return VERB_HINTS.has(token.lower) || VERB_HINTS.has(base)
                || IRREGULAR_PAST_VERBS.has(token.lower)
                || /(?:ed|ing|s)$/u.test(token.lower);
        });
        // Every token capitalised or numeric is a name, label or heading ("Daniel",
        // "Roughly 1."), not a missing-verb fragment.
        const labelLike = sentence.tokens.length > 0 && sentence.tokens.every((token) => token.value[0] !== token.value[0].toLocaleLowerCase());
        // A dotted abbreviation split by the sentence parser ("e.g." -> "g.")
        // leaves a one-token span that is not a prose fragment at all, and a
        // single-word abbreviation before a new sentence ("etc. The rest…") is
        // not a missing-verb sentence either.
        const abbrevSpan = sentence.text.trim();
        const abbreviationRemnant = sentence.tokens.length === 1
            && /^[\p{L}.]+\.$/u.test(abbrevSpan)
            && (isAbbreviationWord(abbrevSpan) || abbrevSpan.length <= 2 || abbrevSpan.replace(/\.$/u, "").includes("."));
        if (sentence.tokens.length >= 1 && sentence.tokens.length <= 3 && !hasVerb && !labelLike && !abbreviationRemnant && !/[!?]$/u.test(sentence.text)) {
            pushIssue(issues, makeIssue("structure-fragment", sentence.start, sentence.end, sentence.text, "", "sentence structure", "low", "Possible sentence fragment", "This short sentence may be missing a verb. Keep it if the fragment is intentional.", 0.65, preferences));
        }
    }
    for (const paragraph of document.paragraphs) {
        const count = paragraph.tokens.length;
        if (count > 150)
            pushIssue(issues, makeIssue("structure-long-paragraph", paragraph.start, paragraph.end, paragraph.text, "", "readability", "low", "Long paragraph", "A shorter paragraph can give the reader a useful pause.", 0.78, preferences));
    }
    const passiveSensitivity = preferences.passiveVoiceSensitivity;
    if (passiveSensitivity !== "off") {
        // Past participles only. A bare -en suffix is not evidence: "are often",
        // "is even" and "are open" are ordinary prose, and each one that fires
        // costs the writer's trust in every real passive that follows.
        const pattern = /\b(?:was|were|is|are|be|been|being)\s+(?:being\s+)?(?:\p{L}+ed|\p{L}*(?:aken|idden|iven|oken|olen|osen|rozen|ritten|roken|hosen|riven|oven|eaten|beaten|fallen|known|grown|shown|thrown|seen|gone|done|built|spent|sent|kept|left|lost|held|made|paid|said|sold|told|found|bound|ground|wound|lent|bent|felt|dealt|swept|crept))\b/giu;
        for (const match of text.matchAll(pattern)) {
            const start = match.index ?? 0;
            // "The walls are red" and "He was tired" are not passive constructions.
            const participle = /(?:\p{L}+ed|\p{L}*(?:aken|idden|iven|oken|olen|osen|rozen|ritten|roken|hosen|riven|oven|eaten|beaten|fallen|known|grown|shown|thrown|seen|gone|done|built|spent|sent|kept|left|lost|held|made|paid|said|sold|told|found|bound|ground|wound|lent|bent|felt|dealt|swept|crept))/iu.exec(match[0].replace(/^\S+\s+/u, ""));
            if (participle && staticEdAdjectives.includes(` ${participle[0].toLowerCase()} `))
                continue;
            // "The variables were held constant" is standard scientific register,
            // not an evasive passive: held/kept plus a result adjective (constant,
            // stable, steady, unchanged) states a result the writer owns, and no
            // actor is missing — rewriting it as "we held the variables constant"
            // changes the emphasis for no reader benefit. "Was held by" still
            // fires: the exemption needs the result adjective right after.
            if (participle && /^(?:held|kept)$/iu.test(participle[0])) {
                // Horizontal whitespace only: the adjective must be in the same
                // clause, not the start of the next paragraph.
                const after = text.slice(start + match[0].length);
                if (/^[ \t]+(?:constant|constantly|stable|steady|unchanged)\b/iu.test(after))
                    continue;
            }
            // Only offer the change where an actor is plausibly missing. Reporting
            // what happened ("the backlog was cleared") is correct, deliberate prose.
            const sentence = document.sentences.find((span) => start >= span.start && start < span.end);
            const textBefore = sentence ? sentence.text.slice(0, Math.max(0, start - sentence.start)) : text.slice(Math.max(0, start - 80), start);
            const hasExplicitActor = /\b(?:by\s+\p{L}+|(?:we|they|he|she|it|someone|the)\s+\w+\s+(?:made|built|created|fixed|found|wrote|sent))\s*$/iu.test(textBefore.trim());
            if (hasExplicitActor)
                continue;
            pushIssue(issues, makeIssue("style-passive-voice", start, start + match[0].length, match[0], "", "passive voice", passiveSensitivity === "strict" ? "medium" : "low", "Consider naming who acts", "This is a passive construction, so the reader cannot tell who is acting. If the actor matters, name them; if the focus on the result is deliberate, keep it.", passiveSensitivity === "strict" ? 0.8 : 0.62, preferences));
        }
    }
    return issues;
}
/**
 * Document-level structural analysis.
 *
 * Sentence rules fix sentences; this layer looks at how the document carries
 * its argument: repeated ideas, paragraphs that do not advance the piece,
 * claims without support, weak transitions, hedging, and a conclusion that
 * introduces something new.
 *
 * Every finding is deliberately conservative and tied to the exact passage.
 * These are editorial judgements, not errors: confidence stays below the
 * objective rules, and the advice names what the paragraph is doing rather
 * than issuing generic instruction like "improve the introduction".
 */
// Structural notes scale with the document rather than staying at a flat five.
// A twenty-section draft has more places for its argument to go wrong than a
// two-paragraph note, and a fixed cap could only ever describe one of them.
const STRUCTURAL_NOTE_MIN = 8;
const STRUCTURAL_NOTE_MAX = 24;
const STRUCTURAL_NOTE_PER_CHECK_MIN = 3;
// Most paragraphs any one word is allowed to link. Keeps the search per
// paragraph bounded without discarding the word.
const COMMON_WORD_PARAGRAPH_LIMIT = 40;
const MIN_PARAGRAPH_WORDS = 15;
const STOP_WORDS = new Set([
    "the", "a", "an", "and", "or", "but", "if", "then", "than", "that", "this", "these", "those", "there", "here",
    "is", "are", "was", "were", "be", "been", "being", "am", "do", "does", "did", "have", "has", "had",
    "i", "you", "he", "she", "it", "we", "they", "me", "him", "her", "us", "them", "my", "your", "his", "its", "our", "their",
    "in", "on", "at", "to", "for", "of", "with", "from", "by", "as", "into", "about", "over", "after", "before",
    "not", "no", "so", "because", "while", "although", "though", "which", "who", "whom", "what", "when", "where", "how", "why",
    "will", "would", "can", "could", "should", "may", "might", "must", "shall", "also", "more", "most", "some", "any", "each", "every", "all", "both",
]);
const HEDGE_WORDS = new Set(["might", "maybe", "perhaps", "possibly", "somewhat", "arguably", "seemingly", "apparently", "fairly", "rather", "quite", "kind of", "sort of"]);
const CLAIM_MARKERS = new Set(["always", "never", "everyone", "nobody", "obviously", "clearly", "proves", "proven", "undeniably", "certainly", "best", "worst"]);
const SUPPORT_MARKERS = ["because", "since", "for example", "for instance", "evidence", "study", "data", "research", "according", "shows that", "means that", "therefore"];
function contentWords(paragraph) {
    return new Set(paragraph.tokens.map((token) => token.lower.split(/[’']/u)[0]).filter((word) => word.length > 3 && !STOP_WORDS.has(word)));
}
function jaccard(left, right) {
    if (left.size === 0 || right.size === 0)
        return 0;
    let shared = 0;
    for (const word of left)
        if (right.has(word))
            shared += 1;
    return shared / (left.size + right.size - shared);
}
function sharedTopicWords(left, right, limit = 3) {
    return [...left].filter((word) => right.has(word)).slice(0, limit);
}
function findGoalTerminology(text, goals, preferences, document = parseDocument(text)) {
    const issues = [];
    const forbidden = goals?.forbiddenTerminology ?? [];
    for (const term of forbidden) {
        const needle = term.trim();
        if (!needle)
            continue;
        const pattern = new RegExp(`\\b${needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "giu");
        for (const match of text.matchAll(pattern)) {
            const start = match.index ?? 0;
            pushIssue(issues, makeIssue("goal-forbidden-term", start, start + match[0].length, match[0], "", "consistency", "medium", "Term you asked to avoid", `Your goals forbid “${needle}”. Replace it with wording that fits the document.`, 0.9, preferences));
        }
    }
    const required = (goals?.requiredTerminology ?? []).map((term) => term.trim()).filter(Boolean);
    if (required.length > 0) {
        const lower = text.toLocaleLowerCase();
        const missing = required.filter((term) => !lower.includes(term.toLocaleLowerCase()));
        const anchor = document.paragraphs[0];
        if (missing.length > 0 && anchor) {
            pushIssue(issues, makeIssue("goal-missing-term", anchor.start, Math.min(anchor.end, anchor.start + 60), text.slice(anchor.start, Math.min(anchor.end, anchor.start + 60)), "", "consistency", "low", "Required terminology missing", `Your goals require ${missing.map((term) => `“${term}”`).join(", ")} somewhere in the draft; none of ${missing.length === 1 ? "it appears" : "them appear"} yet.`, 0.7, preferences));
        }
    }
    return issues;
}
function findDocumentStructure(text, preferences, goals, document = parseDocument(text)) {
    const issues = [];
    const paragraphs = document.paragraphs.filter((paragraph) => paragraph.tokens.length > 0);
    // Claim support and hedging are paragraph-local and hold even in a one-
    // paragraph document; the cross-paragraph checks run only from two up.
    if (paragraphs.length === 0)
        return issues;
    const audience = goals?.audience ?? "general";
    const intent = goals?.intent ?? "inform";
    const formalRegister = audience === "academic" || audience === "professional" || intent === "persuade";
    // How many structural notes this document is allowed to raise.
    //
    // A flat cap of five was wrong in both directions at once. A long draft with
    // many repeated paragraphs filled all five slots in the very first check, so
    // unsupported claims, stacked hedges, and abrupt transitions were never even
    // looked for — the checks that would have been most useful on a long draft
    // were the ones it silenced. And a short draft that genuinely had four
    // different structural problems could only ever hear about three of them.
    //
    // The budget now grows with the document, and no single check may take more
    // than half of it, so a long draft surfaces more problems *and* keeps a
    // variety of them.
    const budget = Math.min(STRUCTURAL_NOTE_MAX, Math.max(STRUCTURAL_NOTE_MIN, Math.ceil(paragraphs.length / 3)));
    // Each of the four scanning checks gets its own quota rather than competing
    // for a shared pool. A shared pool let repeated ideas and unsupported claims
    // use it all, so stacked hedges and abrupt transitions were never reported
    // even on drafts that were full of them.
    //
    // The floor matters: dividing a small budget four ways gave a single note per
    // check, which meant a twelve-paragraph draft with eleven repeated paragraphs
    // was told about one of them. Three per check is the point below which the
    // advice stops being a set and starts being a sample.
    const perCheck = Math.max(STRUCTURAL_NOTE_PER_CHECK_MIN, Math.floor(budget / 4));
    let repeatedIdeas = 0;
    let unsupportedClaims = 0;
    let hedgedParagraphs = 0;
    let abruptTransitions = 0;
    // 1. Repeated argument: a paragraph that substantially restates an earlier
    //    one without adding new material.
    //
    //    Candidates are found through an inverted index on content words rather
    //    than by comparing every paragraph with every earlier paragraph. The
    //    direct comparison was quadratic, which a reader only notices as
    //    "Draftwise got slow and then the tab stopped responding" once a draft
    //    has a few hundred paragraphs.
    //
    //    Every content word indexes its paragraph, and each word's list is capped.
    //    Indexing only each paragraph's rarest few words was tried first and missed
    //    real repeats: two paragraphs can be near-identical and still share none of
    //    a chosen handful, since "rarest" is a tie-break between equally common
    //    words. Skipping words that appear in many paragraphs was tried next and
    //    broke the opposite case, a draft that repeats itself throughout, where
    //    every word is common and nothing was indexed at all. Capping each list
    //    instead keeps the work per paragraph bounded while still finding repeats
    //    wherever they are.
    const wordSets = paragraphs.map((paragraph) => contentWords(paragraph));
    const byWord = new Map();
    for (const [index, paragraph] of paragraphs.entries()) {
        if (repeatedIdeas >= perCheck)
            break;
        if (paragraph.tokens.length < MIN_PARAGRAPH_WORDS)
            continue;
        const words = wordSets[index];
        const candidates = new Set();
        for (const word of words) {
            for (const candidate of byWord.get(word) ?? [])
                candidates.add(candidate);
        }
        for (const previous of candidates) {
            const overlap = jaccard(words, previous.words);
            if (overlap >= 0.55) {
                const topic = sharedTopicWords(words, previous.words);
                repeatedIdeas += 1;
                pushIssue(issues, makeIssue("structure-note-repeated-idea", paragraph.start, Math.min(paragraph.end, paragraph.start + 90), text.slice(paragraph.start, Math.min(paragraph.end, paragraph.start + 90)), "", "fluency", "low", "Repeated idea", `What Draftwise noticed: this paragraph covers nearly the same ground as an earlier one${topic.length ? `, sharing ${topic.map((word) => `“${word}”`).join(" and ")}` : ""}. Why it may matter: readers who already read the earlier point lose momentum here. Consider either cutting this paragraph, or keeping only the sentence that adds new evidence or a new angle.`, 0.6, preferences));
                break;
            }
        }
        const entry = { words };
        for (const word of words) {
            const bucket = byWord.get(word);
            if (!bucket)
                byWord.set(word, [entry]);
            else if (bucket.length < COMMON_WORD_PARAGRAPH_LIMIT)
                bucket.push(entry);
        }
    }
    // 2. Unsupported claim: strong claim language in a paragraph with no
    //    supporting marker anywhere in it.
    if (formalRegister) {
        for (const paragraph of paragraphs) {
            if (unsupportedClaims >= perCheck)
                break;
            const lower = paragraph.text.toLocaleLowerCase();
            const claim = paragraph.tokens.find((token) => CLAIM_MARKERS.has(token.lower));
            if (!claim)
                continue;
            if (SUPPORT_MARKERS.some((marker) => lower.includes(marker)))
                continue;
            unsupportedClaims += 1;
            pushIssue(issues, makeIssue("structure-note-unsupported-claim", claim.start, claim.end, claim.value, "", "clarity", "low", "Claim without support", `What Draftwise noticed: this passage asserts that “${claim.value}” holds without saying why. Why it may matter: an unsupported claim is where a sceptical reader stops trusting the argument. Consider adding one sentence of evidence or a worked example right after this claim.`, 0.55, preferences));
        }
    }
    // 3. Excessive hedging: several hedges stacked in one paragraph weaken the
    //    point instead of qualifying it.
    if (formalRegister) {
        for (const paragraph of paragraphs) {
            if (hedgedParagraphs >= perCheck)
                break;
            const hedges = paragraph.tokens.filter((token) => HEDGE_WORDS.has(token.lower));
            if (hedges.length < 3)
                continue;
            hedgedParagraphs += 1;
            pushIssue(issues, makeIssue("structure-note-hedging", hedges[0].start, hedges[0].end, hedges[0].value, "", "tone", "low", "Stacked hedges", `What Draftwise noticed: this passage qualifies itself ${hedges.length} times (“${hedges.slice(0, 3).map((token) => token.value).join("”, “")}”). Why it may matter: stacked hedges read as doubt rather than care, and weaken a point the writer may actually hold confidently. Consider keeping the single strongest qualifier and removing the rest.`, 0.55, preferences));
        }
    }
    // 4. Conclusion introducing a new idea: the closing paragraph is the first
    //    place a substantial topic word appears. Only meaningful when there is a
    //    body before it to conclude.
    const last = paragraphs[paragraphs.length - 1];
    if (paragraphs.length >= 2 && last && last.tokens.length >= 15 && (intent === "persuade" || intent === "inform")) {
        const earlierWords = new Set(paragraphs.slice(0, -1).flatMap((paragraph) => [...contentWords(paragraph)]));
        const newWords = [...contentWords(last)].filter((word) => !earlierWords.has(word));
        if (newWords.length >= 2) {
            pushIssue(issues, makeIssue("structure-note-conclusion-new-idea", last.start, Math.min(last.end, last.start + 90), text.slice(last.start, Math.min(last.end, last.start + 90)), "", "fluency", "low", "New idea in the conclusion", `What Draftwise noticed: the closing paragraph brings up ${newWords.slice(0, 2).map((word) => `“${word}”`).join(" and ")}, which appears nowhere earlier in the draft. Why it may matter: a conclusion that raises new material leaves the reader without a place to weigh it. Consider moving this point into the body, or closing instead by returning to what has already been argued.`, 0.55, preferences));
        }
    }
    // 5. Weak transition: a paragraph opening on a bare connector or dangling
    //    "This…" after a paragraph about something else.
    for (let index = 1; index < paragraphs.length && abruptTransitions < perCheck; index += 1) {
        const paragraph = paragraphs[index];
        const first = paragraph.tokens[0];
        if (!first)
            continue;
        const opener = paragraph.text.slice(0, 40);
        const startsWithThis = /^this\s+[\p{L}]+/iu.test(opener);
        const startsWithConnector = /^(also|and|but|so|then)\b/iu.test(opener);
        if (!startsWithThis && !(startsWithConnector && formalRegister))
            continue;
        const previousWords = contentWords(paragraphs[index - 1]);
        const currentWords = contentWords(paragraph);
        // A "This X" opener only misleads when X's topic is absent from the
        // previous paragraph: otherwise it is a perfectly good transition.
        const followWord = paragraph.tokens[1]?.lower ?? "";
        const bridging = previousWords.has(followWord) || jaccard(previousWords, currentWords) > 0.2;
        if (bridging)
            continue;
        abruptTransitions += 1;
        pushIssue(issues, makeIssue("structure-note-weak-transition", first.start, paragraph.tokens[Math.min(2, paragraph.tokens.length - 1)].end, text.slice(first.start, paragraph.tokens[Math.min(2, paragraph.tokens.length - 1)].end), "", "fluency", "low", "Abrupt transition", `What Draftwise noticed: “${opener.trim().split(/\s+/u).slice(0, 3).join(" ")}…” opens on a subject the previous paragraph never introduced. Why it may matter: the reader has to guess the connection instead of following it. Consider naming the link in the first few words — what this paragraph is reacting to, or how it relates to the one above.`, 0.5, preferences));
    }
    return issues;
}
const OUTLINE_STOP_WORDS = new Set([
    "the", "a", "an", "and", "or", "but", "if", "then", "than", "that", "this", "these", "those", "there", "here",
    "is", "are", "was", "were", "be", "been", "being", "am", "do", "does", "did", "done", "have", "has", "had",
    "i", "you", "he", "she", "it", "we", "they", "me", "him", "her", "us", "them", "my", "your", "his", "its", "our", "their",
    "in", "on", "at", "to", "for", "of", "with", "from", "by", "as", "into", "about", "over", "after", "before",
    "not", "no", "so", "because", "while", "although", "though", "which", "who", "whom", "what", "when", "where", "how", "why",
    "will", "would", "can", "could", "should", "may", "might", "must", "shall", "also", "more", "most", "some", "any", "each", "every", "all", "both",
    "up", "out", "down", "off", "own", "same", "very", "just", "now", "only", "even", "still", "much", "many", "one", "two", "first", "last",
]);
const OPENING_CUES = ["however", "but", "yet", "nevertheless", "although", "though", "instead", "on the other hand", "meanwhile", "now"];
const CLOSING_CUES = ["overall", "in conclusion", "to conclude", "to sum up", "in summary", "finally", "ultimately", "in short", "therefore", "for these reasons"];
const TRANSITION_CUES = ["moreover", "furthermore", "in addition", "additionally", "similarly", "likewise", "consequently", "as a result", "for instance", "for example"];
/**
 * A conservative stem so inflections of one word count as one theme.
 *
 * The failure mode to avoid is worse than missing a match: "across" must never
 * become "acros", and "carefully" must not become "careful" while "detail"
 * stays "detail". Only endings that are unambiguous evidence of inflection are
 * removed, and never below three remaining characters, so no theme is ever
 * shorter than a real word fragment.
 */
function stem(word) {
    if (word.length <= 4)
        return word;
    let result = word;
    // -ss plurals and -es verb endings: boxes -> box, watches -> watch.
    if (/(?:sses|xes|zes|ches|shes)$/u.test(result))
        result = result.slice(0, -2);
    // -ies -> -y: studies -> study.
    else if (/ies$/u.test(result))
        result = `${result.slice(0, -3)}y`;
    // -ing only after a plausible stem, and only when something remains.
    else if (/ing$/u.test(result) && result.length >= 8)
        result = result.slice(0, -3);
    // -ed likewise.
    else if (/ed$/u.test(result) && result.length >= 6)
        result = result.slice(0, -2);
    // A plain plural -s, but never a genuine -ss word ("across", "analysis").
    else if (/s$/u.test(result) && !/(?:ss|us|is)$/u.test(result))
        result = result.slice(0, -1);
    return result.length >= 3 ? result : word;
}
function sectionTopic(words) {
    const counts = new Map();
    for (const raw of words) {
        const key = stem(raw);
        if (key.length < 4)
            continue;
        counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    let best = "";
    let bestCount = 0;
    for (const [term, count] of counts) {
        if (count > bestCount || (count === bestCount && term < best)) {
            best = term;
            bestCount = count;
        }
    }
    return bestCount >= 2 ? best : "";
}
/**
 * Split the draft into sections. Paragraphs are the writer's own unit of
 * thought, so sections are built from consecutive paragraphs rather than an
 * arbitrary character count: a section boundary should mean the argument moved.
 * A run of paragraphs is cut when the vocabulary turns over enough that the
 * writer is clearly onto something new.
 */
function buildSections(document, stats) {
    const paragraphs = document.paragraphs.filter((paragraph) => paragraph.tokens.length > 0);
    if (paragraphs.length === 0)
        return [];
    // Target a section roughly every 180 words, but never split a paragraph.
    const targetWords = 180;
    const groups = [];
    let current = [];
    let currentWords = 0;
    for (const paragraph of paragraphs) {
        current.push(paragraph);
        currentWords += paragraph.tokens.length;
        if (currentWords >= targetWords && paragraph.tokens.length < 120) {
            groups.push(current);
            current = [];
            currentWords = 0;
        }
    }
    if (current.length)
        groups.push(current);
    // Now merge adjacent groups that share too much vocabulary to be a real turn.
    const merged = [];
    for (const group of groups) {
        const words = new Set();
        for (const paragraph of group)
            for (const token of paragraph.tokens) {
                const word = token.lower;
                if (word.length > 4 && !OUTLINE_STOP_WORDS.has(word))
                    words.add(stem(word));
            }
        const previous = merged[merged.length - 1];
        if (previous && words.size && previous.words.size) {
            let shared = 0;
            for (const word of words)
                if (previous.words.has(word))
                    shared += 1;
            const overlap = shared / Math.max(1, Math.min(words.size, previous.words.size));
            if (overlap > 0.45) {
                previous.paragraphs.push(...group);
                for (const word of words)
                    previous.words.add(word);
                continue;
            }
        }
        merged.push({ paragraphs: group, words });
    }
    const totalStems = new Set();
    for (const group of merged)
        for (const word of group.words)
            totalStems.add(word);
    const sections = [];
    merged.forEach((group, index) => {
        const start = group.paragraphs[0].start;
        const end = group.paragraphs[group.paragraphs.length - 1].end;
        const sentences = document.sentences.filter((sentence) => sentence.start >= start && sentence.end <= end);
        const words = group.paragraphs.reduce((total, paragraph) => total + paragraph.tokens.length, 0);
        const tokens = group.paragraphs.flatMap((paragraph) => paragraph.tokens.map((token) => token.lower));
        let novelCount = 0;
        const seen = new Set();
        for (const token of tokens) {
            const word = stem(token);
            if (word.length < 4 || OUTLINE_STOP_WORDS.has(word))
                continue;
            if (!seen.has(word)) {
                seen.add(word);
                // Only credit a stem as new if it is new to the whole document, or
                // first appears here rather than being common everywhere.
                if (totalStems.has(word))
                    novelCount += 1;
            }
        }
        const novelty = seen.size ? Math.max(0, Math.min(1, novelCount / Math.max(6, seen.size))) : 0;
        const dominant = sentences.reduce((longest, sentence) => (sentence.tokens.length > longest.tokens.length ? sentence : longest), sentences[0]);
        sections.push({
            id: `section-${index}`,
            index,
            start,
            end,
            opening: (sentences[0]?.text ?? group.paragraphs[0].text).trim().slice(0, 140),
            topic: sectionTopic(tokens),
            dominantSentence: (dominant?.text ?? "").trim().slice(0, 180),
            words,
            sentences: sentences.length,
            novelty,
            filler: false,
            role: "development",
        });
    });
    // A section sandwiched between substantial neighbours that adds little new
    // vocabulary is doing little work. That is a real editorial observation and
    // one the writer cannot see, because locally every sentence looks fine.
    for (let index = 1; index < sections.length - 1; index += 1) {
        const section = sections[index];
        const before = sections[index - 1];
        const after = sections[index + 1];
        if (section.words >= 40 && section.novelty < 0.22 && before.novelty > section.novelty && after.novelty > section.novelty) {
            section.filler = true;
        }
    }
    if (stats.words > 0 && sections.length > 0) {
        const average = stats.words / sections.length;
        // A single section spanning most of the draft means no real structure yet.
        if (sections.length === 1 && average > 260)
            sections[0].filler = sections[0].filler && sections[0].novelty >= 0.2;
    }
    // Roles are assigned last: they depend on novelty and on the final section
    // count, both of which the filler pass above can change.
    for (const section of sections) {
        section.role = section.filler ? "supporting-detail" : roleFor(section, sections.length);
    }
    return sections;
}
/**
 * What a section is doing in the argument.
 *
 * Cheap, local, and useful: "your conclusion introduces a new term" only works
 * if the writer can tell which paragraph is the conclusion. Positions alone are
 * a weak signal, so the opening words and the section's novelty decide it.
 */
function roleFor(section, total) {
    if (total === 1)
        return "development";
    const opening = section.opening.toLocaleLowerCase();
    if (section.index === 0)
        return "opening";
    if (section.index === total - 1)
        return "closing";
    if (section.novelty >= 0.4 && TRANSITION_CUES.some((cue) => opening.includes(cue)))
        return "turn";
    if (section.novelty < 0.2)
        return "supporting-detail";
    return "development";
}
function firstWords(text, count) {
    return text.trim().split(/\s+/u).slice(0, count).join(" ");
}
/**
 * The last few words the reader actually sees.
 *
 * The closing check used to look only at where the final section begins. On a
 * long draft the final section usually runs for many paragraphs, so a summary
 * written as the last paragraph — the most ordinary way to end — sat inside the
 * section and was never examined. The closing cue is looked for in the opening
 * of the last section and in the document's own ending.
 */
function closingWords(document, text) {
    const parts = [];
    const paragraphs = document.paragraphs.filter((paragraph) => paragraph.tokens.length > 0);
    const lastParagraph = paragraphs[paragraphs.length - 1];
    if (lastParagraph)
        parts.push(lastParagraph.text);
    const lastSentence = document.sentences[document.sentences.length - 1];
    if (lastSentence)
        parts.push(text.slice(lastSentence.start, lastSentence.end));
    return firstWords(parts.join(" "), 14).toLocaleLowerCase();
}
/**
 * Build the whole-document reading: an outline, the draft's themes, where its
 * weight sits, and a small set of editorial notes that scale with the draft.
 */
function buildDocumentOutline(text, stats, document = parseDocument(text), options = {}) {
    const resolvedStats = stats;
    const sections = buildSections(document, resolvedStats ?? { words: document.tokens.length, sentences: document.sentences.length, paragraphs: document.paragraphs.length, sentenceLengths: document.sentenceLengths, paragraphLengths: document.paragraphLengths, readingTime: 0, characters: text.length, readability: 0, longSentences: 0, fillerWords: 0, passiveVoice: 0, passiveVoicePercentage: 0, averageSentenceLength: 0, longestSentence: "", vocabularyDiversity: 0, repeatedWords: [], repeatedPhrases: [], fillerWordFrequency: [], commonWords: [] });
    const notes = [];
    const goals = options.goals;
    const preferences = options.preferences;
    // --- Themes -----------------------------------------------------------
    const themeCounts = new Map();
    let themeTotal = 0;
    for (const token of document.tokens) {
        const word = token.lower;
        if (word.length <= 4 || OUTLINE_STOP_WORDS.has(word))
            continue;
        const key = stem(word);
        if (key.length < 4)
            continue;
        themeCounts.set(key, (themeCounts.get(key) ?? 0) + 1);
        themeTotal += 1;
    }
    const themes = [...themeCounts.entries()]
        .filter(([, count]) => count >= 2)
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .slice(0, 6)
        .map(([term, count]) => ({ term, count, share: themeTotal ? count / themeTotal : 0 }));
    // --- Shape ------------------------------------------------------------
    const shape = sections.length === 0 ? "very-short"
        : resolvedStats && resolvedStats.words > 0 && resolvedStats.words < 90 ? "very-short"
            : sections.length === 1 ? (resolvedStats && resolvedStats.words > 400 ? "linear" : "single-idea")
                : sections.length >= 5 ? "sectioned"
                    : (resolvedStats && resolvedStats.paragraphs > sections.length * 3 ? "list-driven" : "linear");
    // --- Weight -----------------------------------------------------------
    const heaviest = sections.reduce((best, section) => (!best || section.words > best.words ? section : best), null);
    const focus = heaviest
        ? heaviest.topic
            ? `The draft spends most of its weight on “${heaviest.topic}”.`
            : `The heaviest part of the draft runs from ${firstWords(heaviest.opening, 6)}...`
        : "The draft is still very short.";
    // --- Editorial notes --------------------------------------------------
    if (sections.length >= 2) {
        // A hard structural turn: the writer changes their mind mid-draft without
        // signalling it. Worth more as the draft gets longer.
        const opener = firstWords(sections[0].opening, 12).toLocaleLowerCase();
        const last = sections[sections.length - 1];
        const closer = firstWords(last.opening, 12).toLocaleLowerCase();
        const openingTurns = OPENING_CUES.some((cue) => opener.includes(cue));
        const closingTurns = CLOSING_CUES.some((cue) => closer.includes(cue))
            || CLOSING_CUES.some((cue) => closingWords(document, text).includes(cue));
        if (openingTurns) {
            notes.push({
                id: "note-opening-turn",
                kind: "structure",
                title: "The draft opens on a contrast",
                detail: "The opening paragraph starts with a contrast (“however”, “but”, “although”) rather than stating the point directly. Readers meet the disagreement before they know what is being disagreed with.",
                suggestion: "Consider naming the point first, then the contrast. Many readers will not carry an unnamed disagreement into the next paragraph.",
                sectionIds: [sections[0].id],
                start: sections[0].start,
                end: sections[0].end,
                confidence: 0.5,
            });
        }
        if (closingTurns) {
            // Point at the final paragraph when that is where the summary actually
            // is, so following the note lands on the wording being criticised.
            const paragraphs = document.paragraphs.filter((paragraph) => paragraph.tokens.length > 0);
            const lastParagraph = paragraphs[paragraphs.length - 1];
            const endsWithCue = lastParagraph
                && CLOSING_CUES.some((cue) => firstWords(lastParagraph.text, 6).toLocaleLowerCase().includes(cue));
            notes.push({
                id: "note-closing-summary",
                kind: "structure",
                title: "The ending summarises rather than lands",
                detail: endsWithCue
                    ? "The final paragraph summarises (“overall”, “in conclusion”). A summary is useful once the reader already agrees; it is less useful as the last thing they read."
                    : "The closing section begins by summarising (“overall”, “in conclusion”). A summary is useful once the reader already agrees; it is less useful as the last thing they read.",
                suggestion: "Consider ending on the single most consequential point, or a concrete next step, and moving the summary one paragraph earlier.",
                sectionIds: [last.id],
                start: endsWithCue ? lastParagraph.start : last.start,
                end: endsWithCue ? lastParagraph.end : last.end,
                confidence: 0.5,
            });
        }
    }
    const fillerSections = sections.filter((section) => section.filler);
    if (fillerSections.length) {
        const worst = fillerSections[0];
        notes.push({
            id: "note-filler-section",
            kind: "balance",
            title: `${fillerSections.length === 1 ? "A section is" : `${fillerSections.length} sections are`} carrying little new ground`,
            detail: fillerSections.length === 1
                ? `The section beginning “${firstWords(worst.opening, 6)}”” mostly restates vocabulary from the sections around it. Nothing in it is wrong; it just does not add much that the neighbouring sections have not already said.`
                : `${fillerSections.length} sections mostly restate vocabulary from the sections around them. They read as effort without adding much the neighbouring sections have not already said.`,
            suggestion: "Consider cutting the shortest of them, or merging them into the section they restate. If they are there to reassure, keep one and let it be brief.",
            sectionIds: fillerSections.map((section) => section.id),
            start: worst.start,
            end: worst.end,
            confidence: 0.5,
        });
    }
    if (sections.length >= 4) {
        const longestSection = heaviest;
        if (longestSection) {
            const share = resolvedStats && resolvedStats.words > 0 ? longestSection.words / resolvedStats.words : 0;
            const median = [...sections].sort((a, b) => a.words - b.words)[Math.floor(sections.length / 2)].words;
            if (share > 0.45 && longestSection.words > median * 1.8) {
                notes.push({
                    id: "note-weight-imbalance",
                    kind: "balance",
                    title: "One section dominates the draft",
                    detail: `The section beginning “${firstWords(longestSection.opening, 6)}”” is about ${Math.round(share * 100)}% of the draft. The other sections are comparatively brief, so the piece reads as one long argument with a short frame around it.`,
                    suggestion: "Consider whether the surrounding sections should be expanded to match, or whether the dominant section should be split so its turns are visible.",
                    sectionIds: [longestSection.id],
                    start: longestSection.start,
                    end: longestSection.end,
                    confidence: 0.5,
                });
            }
        }
    }
    // --- Goal-aware notes -------------------------------------------------
    if (goals && resolvedStats) {
        const required = (goals.requiredTerminology ?? []).map((term) => term.trim()).filter(Boolean);
        if (required.length) {
            const lower = text.toLocaleLowerCase();
            const missing = required.filter((term) => !lower.includes(term.toLocaleLowerCase()));
            if (missing.length && document.paragraphs.length) {
                const anchor = sections[0] ?? { id: "document", start: document.paragraphs[0].start, end: document.paragraphs[0].end };
                notes.push({
                    id: "note-goal-missing-term",
                    kind: "goal",
                    title: `Your goals require ${missing.length === 1 ? "a term" : "terms"} the draft has not used`,
                    detail: `You asked for ${missing.map((term) => `“${term}”`).join(", ")} to appear somewhere. ${missing.length === 1 ? "It does not appear" : "None of them appear"} anywhere in the draft.`,
                    suggestion: "Either work the term into the relevant section, or remove it from your goals if it is no longer needed.",
                    sectionIds: [anchor.id],
                    start: anchor.start,
                    end: anchor.end,
                    confidence: 0.6,
                });
            }
        }
        const target = goals.targetLength;
        if (typeof target === "number" && target > 0 && resolvedStats.words > 0) {
            const ratio = resolvedStats.words / target;
            if (ratio >= 1.5 || ratio <= 0.6) {
                const direction = ratio > 1 ? "longer" : "shorter";
                const first = sections[0];
                notes.push({
                    id: "note-goal-length",
                    kind: "goal",
                    title: `The draft is ${direction === "longer" ? "well over" : "well under"} your target length`,
                    detail: `Your goal is about ${target.toLocaleString()} words; the draft is currently ${resolvedStats.words.toLocaleString()}. That is a note about shape, not a problem to fix on its own.`,
                    suggestion: direction === "longer"
                        ? "Consider whether the sections furthest from your core point are earning their length, or whether a point is being made twice in different words."
                        : "Consider whether the argument needs one more supporting section, or whether the target itself is still right.",
                    sectionIds: first ? [first.id] : [],
                    start: first?.start ?? 0,
                    end: first?.end ?? 0,
                    confidence: 0.5,
                });
            }
        }
        if (goals.intent === "persuade" && resolvedStats.sentences > 4) {
            const requestWords = /(?:\bshould\b|\bmust\b|\bneed(?:s|ed)? to\b|\brecommend\b|\bought-?in\b)/iu;
            const asked = document.sentences.filter((sentence) => requestWords.test(sentence.text)).length;
            if (asked === 0) {
                const first = sections[0];
                notes.push({
                    id: "note-goal-no-request",
                    kind: "goal",
                    title: "The draft never makes a request",
                    detail: `You set the intent to persuade, but no sentence asks the reader to do anything. A persuasive piece can be entirely reasonable and still leave the reader without a next step.`,
                    suggestion: "Consider closing with what you want the reader to do, said plainly. It does not need to be a command.",
                    sectionIds: first ? [first.id] : [],
                    start: first?.start ?? 0,
                    end: first?.end ?? 0,
                    confidence: 0.45,
                });
            }
        }
    }
    // --- Preference-aware note -------------------------------------------
    if (preferences && sections.length >= 3) {
        const contractions = document.tokens.filter((token) => isContraction(token.value)).length;
        if (!preferences.allowContractions && contractions > 0 && goals?.tone !== "casual") {
            const first = sections[0];
            notes.push({
                id: "note-pref-contractions",
                kind: "goal",
                title: "The register is looser than your style profile",
                detail: `Your profile prefers formal wording, and the draft contains ${contractions} contraction${contractions === 1 ? "" : "s"}. Individually each is small; together they set a tone.`,
                suggestion: "Decide deliberately: either loosen the profile, or tighten these where they do not carry voice.",
                sectionIds: first ? [first.id] : [],
                start: first?.start ?? 0,
                end: first?.end ?? 0,
                confidence: 0.45,
            });
        }
    }
    // --- Coverage note ----------------------------------------------------
    // Does the draft state a claim anywhere the reader can point to?
    if (resolvedStats && resolvedStats.sentences >= 6) {
        const claimCue = /(?:\bthe (?:aim|goal|purpose|question|problem) (?:of|is)\b|\bwe (?:aim|argue|set out)\b|\bthis (?:draft|essay|piece|document) (?:argues|considers|examines|explores)\b|\bthe question\b|\bin this (?:essay|piece|draft)\b)/iu;
        if (!claimCue.test(text)) {
            const first = sections[0];
            notes.push({
                id: "note-coverage-no-claim",
                kind: "coverage",
                title: "The draft never says what it is trying to do",
                detail: `Across ${resolvedStats.sentences} sentences, nothing states the aim, question, or claim the piece is working towards. Each section may be clear on its own, but the reader has to assemble the point themselves.`,
                suggestion: "Consider one sentence near the top naming what this draft sets out to do. It makes every later section easier to follow.",
                sectionIds: first ? [first.id] : [],
                start: first?.start ?? 0,
                end: first?.end ?? 0,
                confidence: 0.5,
            });
        }
    }
    // Order notes by position so the UI reads top-to-bottom.
    notes.sort((a, b) => a.start - b.start);
    return { sections, notes, themes, shape, focus };
}
/**
 * A one-line, honest description of how the draft is currently doing, derived
 * from the same signals the outline uses. No score, no judgement: a status the
 * writer can act on.
 */
function summariseDocument(outline, stats, goals) {
    const parts = [];
    const sectionCount = outline.sections.length;
    parts.push(sectionCount <= 1 ? "One continuous section" : `${sectionCount} sections`);
    if (outline.themes[0])
        parts.push(`centred on “${outline.themes[0].term}”`);
    if (outline.themes[1])
        parts.push(`with “${outline.themes[1].term}” recurring`);
    const filler = outline.sections.filter((section) => section.filler).length;
    if (filler)
        parts.push(`${filler} low-weight section${filler === 1 ? "" : "s"}`);
    if (goals)
        parts.push(`written for a ${goals.audience} audience to ${goals.intent}`);
    if (stats.longSentences > 0)
        parts.push(`${stats.longSentences} long sentence${stats.longSentences === 1 ? "" : "s"}`);
    return `${parts.join(", ")}.`;
}
/**
 * Goal-aware, contextual explanation.
 *
 * The rules produce correct but generic advice: "A more specific noun may help
 * the reader understand exactly what you mean." That sentence is true of every
 * vague word in every document, so it tells the writer nothing they can act on.
 *
 * The information needed to make it specific is already on the issue: which rule
 * fired, how confident the rule was, how much it matters, and why it ranked
 * where it did. This module turns that into language tied to *this* draft's
 * audience, intent, tone and register.
 *
 * It is pure, local, and deterministic. No provider call, no network, no
 * latency. This is the layer that keeps Draftwise useful with AI switched off.
 */
const AUDIENCE_NOUN = {
    general: "a general reader",
    academic: "an academic reader",
    professional: "a professional reader",
    technical: "a technical reader",
    casual: "a casual reader",
};
const INTENT_PHRASE = {
    inform: "inform the reader",
    explain: "explain this",
    persuade: "persuade the reader",
    describe: "describe this accurately",
    story: "carry the reader through the narrative",
};
const TONE_NOUN = {
    neutral: "a neutral voice",
    confident: "a confident voice",
    friendly: "a friendly voice",
    professional: "a professional voice",
    formal: "a formal voice",
    casual: "a casual voice",
};
/**
 * Why this finding is ranked where it is, in one sentence.
 *
 * The ranking already made a defensible decision from transparent inputs. This
 * surfaces that decision instead of leaving the writer to guess why an obvious
 * typo sits below an optional style note.
 */
function explainRanking(issue, goals) {
    const parts = [];
    const tierReason = issue.tier === "fix-first"
        ? "Treated as a likely mistake"
        : issue.tier === "improve"
            ? "Worth improving for this draft"
            : "Optional — take it only if it matches your intent";
    if (issue.confidence >= 0.9)
        parts.push("Draftwise is highly confident in this detection");
    else if (issue.confidence >= 0.75)
        parts.push("Reasonably confident");
    else
        parts.push(`Lower confidence (${Math.round(issue.confidence * 100)}%) — safe to ignore if the text is deliberate`);
    if (issue.reasonCodes.includes("register-dampened")) {
        parts.push(goals
            ? `Ranked lower because it matters less for ${AUDIENCE_NOUN[goals.audience]} in ${TONE_NOUN[goals.tone]}`
            : "Ranked lower because it matters less for this register");
    }
    if (issue.groupedCount > 0) {
        parts.push(`Same pattern appears ${issue.groupedCount} more time${issue.groupedCount === 1 ? "" : "s"} in the draft`);
    }
    return `${tierReason}. ${parts.join(". ")}.`;
}
/**
 * The goal-aware "why this matters here" line.
 *
 * Written per rule family so it says something true about the register the
 * writer actually chose, rather than restating the rule's own description.
 */
function explainRelevance(issue, goals) {
    if (!goals)
        return null;
    const audience = AUDIENCE_NOUN[goals.audience];
    const intent = INTENT_PHRASE[goals.intent];
    const tone = TONE_NOUN[goals.tone];
    const family = familyFor(issue.ruleId);
    switch (family) {
        case "spelling-lexicon":
            return goals.audience === "technical"
                ? `Technical drafts are read closely and corrected quickly. A wrong term here costs more than it would in a casual note.`
                : `Spelling is checked everywhere, but it is the one error no reader forgives silently.`;
        case "wordiness":
            return goals.intent === "persuade"
                ? `You are trying to ${intent}. Padding works against that: every hedge is a sentence the reader does not get back.`
                : goals.audience === "academic"
                    ? `Academic readers are tracking your argument. Thinner wording makes that argument easier to follow.`
                    : `Thinner wording makes the point faster without changing what you meant.`;
        case "clarity-vague-word":
            return goals.audience === "academic"
                ? `In academic writing the reader cannot evaluate a claim they cannot pin down. Naming the specific thing is usually the whole fix.`
                : goals.intent === "explain"
                    ? `You are trying to ${intent}. A vague noun leaves the reader guessing what you are describing.`
                    : `A specific noun tells the reader exactly what you mean instead of leaving them to work it out.`;
        case "style-passive-voice":
            return goals.audience === "professional"
                ? `In professional writing the actor usually matters: who decided, who owns it, who acts.`
                : goals.tone === "formal"
                    ? `Formal writing often keeps the passive for genuine reasons. Change it only where the actor matters.`
                    : `Passive voice hides who acts. Keep it when the result is genuinely the point, and name the actor when it is not.`;
        case "conciseness-filler":
            return goals.tone === "confident"
                ? `You set a ${tone}. Filler undercuts it — a confident sentence does not need “basically” to sound sure.`
                : goals.audience === "casual"
                    ? `In casual writing these words carry tone as much as padding. Leave them if they are doing that job.`
                    : `Filler words weaken emphasis. Every one of them spends the reader's attention for nothing.`;
        case "structure-long-sentence":
            return goals.intent === "story"
                ? `Narrative sentences can run long without losing the reader, but this one asks them to hold several ideas at once.`
                : goals.audience === "academic"
                    ? `Long sentences are the main thing that costs an academic reader your argument. Splitting this one is usually worth it.`
                    : `Long sentences ask the reader to hold several ideas at once. Splitting one is often easier than rewriting it.`;
        case "structure-sticky-sentence":
            return goals.audience === "academic"
                ? `Academic readers will look for the claim inside this sentence. If most of it is connecting words, the claim is doing very little work.`
                : goals.intent === "persuade"
                    ? `You are trying to ${intent}. A sentence built from connecting words gives the reader nothing to hold onto.`
                    : `Most of this sentence is connective tissue, so the reader has to work out what it is actually saying.`;
        case "structure-fragment":
            return goals.intent === "story"
                ? `Fragments are normal in narrative prose. Keep this one if the rhythm is doing the work.`
                : `A sentence without a verb can read as a thought rather than a claim. Keep it only if that is deliberate.`;
        case "cliche":
            return goals.tone === "formal"
                ? `A familiar phrase can undercut a formal voice because the reader stops hearing your words.`
                : `Clichés are less precise than the concrete thing they stand in for.`;
        case "style-contractions":
            return goals.tone === "formal"
                ? `You set a ${tone}. Contractions read as informal in that register.`
                : `Your style profile prefers avoiding contractions.`;
        case "style-intensifier":
            return goals.tone === "confident"
                ? `An intensifier weakens a confident sentence. “Very good” is weaker than “good”.`
                : `Intensifiers add emphasis without adding meaning, and readers notice the gap.`;
        case "consistency-preferred-term":
            return `Consistency is what makes terminology usable. Your style guide already says which form you want.`;
        case "repetition-repeated-phrase":
            return goals.audience === "casual"
                ? `Repeating a short phrase is normal in casual writing. Keep it when it lands.`
                : `A repeated phrase reads as an accident unless it is deliberate emphasis.`;
        case "repetition-sentence-opening":
            return `Several nearby sentences start the same way, which flattens the rhythm.`;
        default:
            return `Worth weighing against your goal to ${intent} for ${audience}.`;
    }
}
/** Coarse grouping used to pick the right relevance sentence. */
function familyFor(ruleId) {
    if (ruleId.startsWith("wordiness-"))
        return "wordiness";
    if (ruleId.startsWith("style-cliche-"))
        return "cliche";
    if (ruleId.startsWith("spelling-"))
        return "spelling-lexicon";
    return ruleId;
}
/**
 * Build the full explanation a writer sees on a suggestion card.
 *
 * Ordering matters: what to do first, then why it matters here, then how
 * confident the ranking is. The base rule text is kept last because it is the
 * least specific part.
 */
function buildExplanation(issue, goals, preferences) {
    const relevance = explainRelevance(issue, goals);
    return {
        base: issue.explanation,
        ranking: explainRanking(issue, goals),
        relevance,
        action: buildAction(issue, goals, preferences),
    };
}
/**
 * A concrete next step. Every suggestion gets one, because “consider revising”
 * is not an action a writer can take between meetings.
 */
function buildAction(issue, goals, preferences) {
    const family = familyFor(issue.ruleId);
    if (family === "spelling-lexicon") {
        const inDictionary = preferences?.personalDictionary?.some((word) => word.toLocaleLowerCase() === issue.original.trim().toLocaleLowerCase());
        return inDictionary
            ? "It is in your personal dictionary, so this may be a false alarm — check the case and the surrounding word."
            : "Correct it, or add the word to your personal dictionary if the spelling is deliberate.";
    }
    if (family === "consistency-preferred-term") {
        return `Replace every occurrence with “${issue.replacement.trim()}”, then check the rest of the draft for the same choice.`;
    }
    if (issue.replacement && issue.replacement.trim() && issue.replacement !== issue.original) {
        return `Replace “${truncate(issue.original)}” with “${truncate(issue.replacement)}”.`;
    }
    if (family === "wordiness" || family === "conciseness-filler" || family === "clarity-vague-word") {
        return goals?.intent === "persuade"
            ? "Rewrite the sentence without it, then check the sentence still argues the same point."
            : "Rewrite the sentence without it. If the sentence stops meaning the same thing, keep the word.";
    }
    if (family === "structure-long-sentence") {
        return "Split it at the point where the sentence changes subject, and read the two halves on their own.";
    }
    if (family === "style-passive-voice") {
        return "Name the actor before the verb — or keep it, if the result really is the point.";
    }
    if (issue.groupedCount > 0) {
        return `Fix this one, then use “Replace all” on the group to catch the ${issue.groupedCount} other occurrence${issue.groupedCount === 1 ? "" : "s"}.`;
    }
    return "Read the sentence once more; keep it if the current wording is what you meant.";
}
function truncate(value, max = 48) {
    const trimmed = value.trim();
    return trimmed.length <= max ? trimmed : `${trimmed.slice(0, max - 1)}…`;
}
/**
 * Document-wide consistency.
 *
 * Nothing here asks "which of these is right?". A document that says "colour"
 * throughout is not inconsistent, and neither is one that says "color"
 * throughout. Inconsistency is only visible across the whole draft: the writer
 * used one form to open and a different form later, usually because a section
 * was written days apart or pasted from elsewhere.
 *
 * That is why this is a separate pass. Every rule below must see both variants
 * before it is willing to say anything, and it only ever flags the minority
 * form, pointing at the majority as the one to keep. All of it runs locally and
 * deterministically, so a long draft gets this reasoning with no AI at all.
 */
/**
 * Variant families. Each entry lists spellings of the same word; only families
 * the draft has actually mixed produce a finding.
 */
const SPELLING_VARIANTS = [
    ["colour", "color"], ["colours", "colors"], ["favour", "favor"], ["favours", "favors"],
    ["behaviour", "behavior"], ["behaviours", "behaviors"], ["honour", "honor"], ["labour", "labor"],
    ["neighbour", "neighbor"], ["neighbours", "neighbors"], ["centre", "center"], ["centres", "centers"],
    ["theatre", "theater"], ["metre", "meter"], ["metres", "meters"], ["litre", "liter"], ["litres", "liters"],
    ["defence", "defense"], ["offence", "offense"], ["licence", "license"], ["practise", "practice"],
    ["organisation", "organization"], ["organisations", "organizations"], ["organise", "organize"],
    ["recognise", "recognize"], ["realise", "realize"], ["analyse", "analyze"], ["summarise", "summarize"],
    ["apologise", "apologize"],
    ["travelling", "traveling"], ["cancelled", "canceled"], ["labelled", "labeled"], ["fuelled", "fueled"],
    ["modelled", "modeled"], ["signalled", "signaled"], ["catalogue", "catalog"], ["dialogue", "dialog"],
];
/**
 * Words that mean the same thing. Mixing two of these is a genuine house-style
 * drift even when both are perfectly good English, and the reader notices the
 * seam between sections even if they cannot name it.
 *
 * Every family stays within one part of speech. A family that mixed "use" with
 * "utilisation" would suggest replacing a verb with a noun at every occurrence,
 * which is how a consistency rule starts producing ungrammatical text.
 */
const SYNONYM_FAMILIES = [
    ["utilise", "utilize"], ["utilisation", "utilization"], ["utilises", "utilizes"],
    ["whilst", "while"], ["purchase", "buy"], ["purchase", "procure"], ["assist", "help"], ["attempt", "try"],
    ["acknowledgement", "acknowledgment"], ["judgement", "judgment"], ["enrolment", "enrollment"],
    ["fulfilment", "fulfillment"], ["instalment", "installment"], ["skilful", "skillful"],
    ["programme", "program"], ["programmes", "programs"], ["specialised", "specialized"],
    ["organisation", "organization"], ["organised", "organized"], ["recognised", "recognized"],
    ["realised", "realized"], ["analysed", "analyzed"], ["summarised", "summarized"],
    ["authorised", "authorized"], ["prioritised", "prioritized"], ["minimised", "minimized"],
    ["maximised", "maximized"], ["standardised", "standardized"], ["emphasised", "emphasized"],
    ["criticised", "criticized"], ["customised", "customized"], ["centralise", "centralize"],
];
/**
 * Pairs where one form is simply the long way of saying the other.
 *
 * These used to live in SYNONYM_FAMILIES, which made them symmetric: the
 * dominant form won, so a draft that said "before" more often than "prior to"
 * was told to replace "before" with "prior to". That inverted the engine's own
 * conciseness rules and made it recommend exactly the padding a writer was
 * avoiding. A wordy form is now only ever the thing being flagged.
 *
 * Order matters: [wordy, plain].
 */
const WORDY_VARIANTS = [
    ["terminate", "end"], ["commence", "start"], ["additional", "extra"],
    ["numerous", "many"], ["approximately", "about"], ["demonstrate", "show"],
    ["sufficient", "enough"], ["prior to", "before"], ["subsequent to", "after"],
    ["in the event that", "if"], ["at the present time", "now"],
    ["in spite of the fact that", "although"], ["due to the fact that", "because"],
    ["for the purpose of", "for"], ["in order to", "to"], ["with regard to", "about"],
    ["a large number of", "many"], ["the majority of", "most"], ["is able to", "can"],
    ["has the ability to", "can"], ["make a decision", "decide"],
    ["provide assistance", "help"], ["in close proximity", "near"],
    ["at this point in time", "now"],
    // Both -ise spellings are the long way round "use"; they are still compared
    // with each other above as a dialect pair.
    ["utilise", "use"], ["utilize", "use"],
];
/** British and American -ise/-ize endings, checked only when both appear. */
const SUFFIX_VARIANTS = [
    ["organisation", "organize"], ["realise", "realize"], ["recognise", "recognize"],
    ["analyse", "analyze"], ["summarise", "summarize"], ["apologise", "apologize"],
    ["prioritise", "prioritize"], ["emphasise", "emphasize"], ["criticise", "criticize"],
    ["minimise", "minimize"], ["maximise", "maximize"], ["standardise", "standardize"],
    ["specialise", "specialize"], ["visualise", "visualize"], ["utilise", "utilize"],
];
/** Number words that should not drift between digits and words. */
const NUMBER_WORDS = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
/** Digit forms that count as the other half of the number-format rule. */
const NUMBER_DIGITS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10"];
const NUMBER_WORD_SET = new Set(NUMBER_WORDS);
/**
 * The digit form of each number word.
 *
 * This rule replaces a number word with its digit, never with a different
 * number word. It previously reused resolveInconsistency's winning word, which
 * meant a draft could be told "three" should be "five" — a suggestion that
 * silently rewrites the facts of the sentence.
 */
const NUMBER_WORD_DIGITS = {
    one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7",
    eight: "8", nine: "9", ten: "10", eleven: "11", twelve: "12",
};
const SINGLE_WORD_FORMS = new Map();
const MULTI_WORD_FORMS = new Map();
function registerForm(form) {
    const words = form.toLowerCase().split(/\s+/u);
    if (words.length === 1) {
        const forms = SINGLE_WORD_FORMS.get(words[0]) ?? [];
        if (!forms.includes(form))
            forms.push(form);
        SINGLE_WORD_FORMS.set(words[0], forms);
        return;
    }
    const specs = MULTI_WORD_FORMS.get(words[0]) ?? [];
    if (!specs.some((spec) => spec.form === form))
        specs.push({ form, words });
    MULTI_WORD_FORMS.set(words[0], specs);
}
for (const family of SPELLING_VARIANTS)
    for (const form of family)
        registerForm(form);
for (const [british, american] of SUFFIX_VARIANTS) {
    registerForm(british);
    registerForm(american);
}
for (const family of SYNONYM_FAMILIES)
    for (const form of family)
        registerForm(form);
for (const [wordy, plain] of WORDY_VARIANTS) {
    registerForm(wordy);
    registerForm(plain);
}
for (const digit of NUMBER_DIGITS)
    registerForm(digit);
for (const word of NUMBER_WORDS)
    registerForm(word);
function isWordCode(code) {
    return (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95;
}
function isWhitespaceGap(text, from, to) {
    for (let index = from; index < to; index += 1) {
        const code = text.charCodeAt(index);
        if (code === 32 || (code >= 9 && code <= 13) || code === 0xa0 || code === 0x1680 || (code >= 0x2000 && code <= 0x200a) || code === 0x2028 || code === 0x2029 || code === 0x202f || code === 0x205f || code === 0x3000 || code === 0xfeff)
            continue;
        return false;
    }
    return true;
}
/**
 * One pass over the draft counts every form the rules below ask about. It
 * used to run a separate full-text regex per form, around 240 scans of the
 * whole document, which dominated this pass on long drafts. Tokens are
 * maximal ASCII word runs, the same boundaries the regex word boundary uses,
 * and a multi-word form only matches when the gaps between its words are
 * whitespace, the same condition the regex whitespace run enforces.
 *
 * Only counts are kept here. Occurrences are collected afterwards for the few
 * forms that actually get flagged, so a clean draft allocates no occurrence
 * objects at all.
 */
function buildFormIndex(text) {
    const starts = [];
    const ends = [];
    const lowers = [];
    let position = 0;
    while (position < text.length) {
        if (!isWordCode(text.charCodeAt(position))) {
            position += 1;
            continue;
        }
        const start = position;
        position += 1;
        while (position < text.length && isWordCode(text.charCodeAt(position)))
            position += 1;
        starts.push(start);
        ends.push(position);
        lowers.push(text.slice(start, position).toLowerCase());
    }
    const counts = new Map();
    const bump = (form) => counts.set(form, (counts.get(form) ?? 0) + 1);
    for (let token = 0; token < starts.length; token += 1) {
        const lower = lowers[token];
        const singleForms = SINGLE_WORD_FORMS.get(lower);
        if (singleForms) {
            for (const form of singleForms) {
                // A number word used to count something specific is fine. Only count
                // it when no percent sign follows, matching the number-format rule.
                if (NUMBER_WORD_SET.has(form) && text[ends[token]] === "%")
                    continue;
                bump(form);
            }
        }
        const multiForms = MULTI_WORD_FORMS.get(lower);
        if (!multiForms)
            continue;
        for (const spec of multiForms) {
            const { words } = spec;
            if (token + words.length > starts.length)
                continue;
            let matched = true;
            for (let offset = 1; offset < words.length; offset += 1) {
                if (lowers[token + offset] !== words[offset] || !isWhitespaceGap(text, ends[token + offset - 1], starts[token + offset])) {
                    matched = false;
                    break;
                }
            }
            if (matched)
                bump(spec.form);
        }
    }
    return { starts, ends, lowers, counts };
}
function countForms(index, forms) {
    const found = new Map();
    for (const form of forms) {
        const count = index.counts.get(form);
        if (count)
            found.set(form, count);
    }
    return found;
}
function collectOccurrences(text, index, form, skipPercent = false) {
    const words = form.toLowerCase().split(" ");
    const occurrences = [];
    if (words.length === 1) {
        const lower = words[0];
        for (let token = 0; token < index.lowers.length; token += 1) {
            if (index.lowers[token] !== lower)
                continue;
            const start = index.starts[token];
            const end = index.ends[token];
            if (skipPercent && text[end] === "%")
                continue;
            occurrences.push({ start, end, value: text.slice(start, end) });
        }
        return occurrences;
    }
    for (let token = 0; token + words.length <= index.lowers.length; token += 1) {
        if (index.lowers[token] !== words[0])
            continue;
        let matched = true;
        for (let offset = 1; offset < words.length; offset += 1) {
            if (index.lowers[token + offset] !== words[offset] || !isWhitespaceGap(text, index.ends[token + offset - 1], index.starts[token + offset])) {
                matched = false;
                break;
            }
        }
        if (!matched)
            continue;
        const start = index.starts[token];
        const end = index.ends[token + words.length - 1];
        occurrences.push({ start, end, value: text.slice(start, end) });
        token += words.length - 1;
    }
    return occurrences;
}
/**
 * Decide whether a set of variants is genuinely mixed, and if so which form to
 * flag. A family is only inconsistent when a second form appears at least once
 * AND the dominant form is used clearly more often, so a single slip is caught
 * without punishing a deliberate choice made once.
 */
function resolveInconsistency(families, minimumDominance = 2) {
    if (families.size < 2)
        return null;
    const ranked = [...families.entries()].sort((left, right) => right[1] - left[1]);
    const [keep, keepCount] = ranked[0];
    const [flag, flagCount] = ranked[1];
    if (keepCount < minimumDominance)
        return null;
    if (keepCount <= flagCount)
        return null;
    return { keep, flag, keepCount, flagCount };
}
/**
 * The most frequent English words, which can never be a mis-capitalised name.
 *
 * "The" opens most sentences in most documents. Once the capitalisation check
 * compared every occurrence rather than only the capitalised ones, that made
 * it report "the" -> "The" across ordinary prose.
 */
const NON_NAME_WORDS = new Set([
    "the", "and", "that", "have", "for", "not", "with", "you", "this", "but",
    "his", "from", "they", "say", "her", "she", "will", "one", "all", "would",
    "there", "their", "what", "out", "about", "who", "get", "which", "when",
    "make", "can", "like", "time", "just", "him", "know", "take", "people",
    "into", "year", "your", "good", "some", "could", "them", "see", "other",
    "than", "then", "now", "look", "only", "come", "its", "over", "think",
    "also", "back", "after", "use", "two", "how", "our", "work", "first",
    "well", "way", "even", "new", "want", "because", "any", "these", "give",
    "day", "most", "was", "were", "been", "has", "had", "are", "was", "did",
    "does", "but", "its", "it's", "being", "from", "where", "while", "should",
]);
function findConsistencyIssues(text, preferences, document = parseDocument(text)) {
    const issues = [];
    const claimed = new Uint8Array(text.length);
    const index = buildFormIndex(text);
    /** Never flag overlapping spans: the same word cannot be two kinds of drift. */
    const isFree = (start, end) => {
        for (let index = start; index < end; index += 1)
            if (claimed[index])
                return false;
        return true;
    };
    const claim = (start, end) => {
        for (let index = start; index < end; index += 1)
            claimed[index] = 1;
    };
    const flagOccurrences = (occurrences, replacement, ruleId, title, explanation, severity, confidence) => {
        for (const occurrence of occurrences) {
            if (!isFree(occurrence.start, occurrence.end))
                continue;
            claim(occurrence.start, occurrence.end);
            pushIssue(issues, makeIssue(ruleId, occurrence.start, occurrence.end, occurrence.value, preserveCase(occurrence.value, replacement), "consistency", severity, title, explanation(occurrence.value), confidence, preferences));
        }
    };
    const occurrenceCache = new Map();
    const percentOccurrenceCache = new Map();
    const occurrencesFor = (form, skipPercent = false) => {
        const cache = skipPercent ? percentOccurrenceCache : occurrenceCache;
        const cached = cache.get(form);
        if (cached)
            return cached;
        const collected = collectOccurrences(text, index, form, skipPercent);
        cache.set(form, collected);
        return collected;
    };
    // 1. Spelling variants: colour/color, organisation/organization, and so on.
    for (const family of SPELLING_VARIANTS) {
        const forms = countForms(index, family);
        const decision = resolveInconsistency(forms);
        if (!decision)
            continue;
        flagOccurrences(occurrencesFor(decision.flag), decision.keep, "consistency-spelling-variant", "Mixed spelling in this draft", (value) => `This draft uses “${decision.keep}” ${decision.keepCount} times and “${value}” ${decision.flagCount === 1 ? "once" : `${decision.flagCount} times`}. Picking one spelling throughout is what a reader notices first.`, "medium", 0.9);
    }
    // 2. -ise/-ize endings appearing alongside each other in one document.
    for (const [british, american] of SUFFIX_VARIANTS) {
        const forms = countForms(index, [british, american]);
        const decision = resolveInconsistency(forms, 2);
        if (!decision)
            continue;
        flagOccurrences(occurrencesFor(decision.flag), decision.keep, "consistency-ise-ize", "Mixed -ise and -ize endings", (value) => `This draft mostly writes “${decision.keep}” but also “${value}”. The two endings together read as an editing seam.`, "low", 0.82);
    }
    // 3. Synonym pairs: different words for the same thing, in one document.
    for (const family of SYNONYM_FAMILIES) {
        const forms = countForms(index, family);
        const decision = resolveInconsistency(forms, 2);
        if (!decision)
            continue;
        flagOccurrences(occurrencesFor(decision.flag), decision.keep, "consistency-synonym-drift", "Two words for the same thing", (value) => `This draft uses “${decision.keep}” ${decision.keepCount} times and “${value}” ${decision.flagCount === 1 ? "once" : `${decision.flagCount} times`}. Switching between them is a common sign of text written in separate sittings.`, "low", 0.78);
    }
    // 3b. Wordy vs plain: only ever flag the long form, and only when the
    //     shorter form is also in use, so this stays a consistency rule rather
    //     than a second conciseness rule.
    for (const [wordy, plain] of WORDY_VARIANTS) {
        if (!index.counts.get(wordy))
            continue;
        if (!index.counts.get(plain))
            continue;
        flagOccurrences(occurrencesFor(wordy), plain, "consistency-synonym-drift", "The long way round", (value) => `This draft also writes “${plain}”, but uses “${value}” here. The shorter form reads better without changing the meaning.`, "low", 0.78);
    }
    // 4. Numbers written as words in some places and digits in others.
    const digitNumbers = countForms(index, NUMBER_DIGITS);
    const wordNumbers = new Map();
    for (const number of NUMBER_WORDS) {
        // A number word used to count something specific is fine. Only flag it
        // when a digit sits in the same document for the same small magnitude.
        const count = index.counts.get(number);
        if (count)
            wordNumbers.set(number, count);
    }
    const numberDecision = resolveInconsistency(wordNumbers, 3);
    if (numberDecision && digitNumbers.size >= 2) {
        const replacement = NUMBER_WORD_DIGITS[numberDecision.flag];
        if (replacement) {
            flagOccurrences(occurrencesFor(numberDecision.flag, true), replacement, "consistency-number-format", "Numbers switch between words and digits", (value) => `This draft writes small numbers as digits elsewhere but as “${value}” here. One format is easier to scan.`, "low", 0.7);
        }
    }
    // 5. Capitalisation drift on a name. "Acme" then "ACME" then "acme" is a
    //    consistency problem no sentence-level rule can see. The word has to be
    //    used as a name first: if the same letters appear mostly in lower case it
    //    is an ordinary word ("may", "us", "will"), and flagging its capitalisation
    //    would be wrong rather than helpful.
    const sentenceStarts = new Set(document.sentences.map((sentence) => sentence.start));
    const byWord = new Map();
    for (const token of document.tokens) {
        if (!/^[A-Za-z][A-Za-z'-]{2,}$/u.test(token.value))
            continue;
        const list = byWord.get(token.lower) ?? [];
        list.push({ start: token.start, end: token.end, value: token.value, sentenceInitial: sentenceStarts.has(token.start) });
        byWord.set(token.lower, list);
    }
    for (const [key, occurrences] of byWord) {
        if (occurrences.length < 3)
            continue;
        const capitalised = occurrences.filter((occurrence) => /^[A-Z]/u.test(occurrence.value));
        // Only a word the writer consistently capitalises can have its shape checked.
        if (capitalised.length < occurrences.length * 0.6)
            continue;
        // ...and it has to be a word that can be a name. Grouping every occurrence
        // (rather than only the capitalised ones, which made the lowercase case in
        // the comment above unreachable) also starts reporting "the" -> "The" in any
        // document that opens sentences with an article, so ordinary English words
        // are excluded outright.
        if (NON_NAME_WORDS.has(key))
            continue;
        // Group every occurrence, not just the capitalised ones. Building the map
        // from `capitalised` alone meant every key was already capitalised, so the
        // lowercase case in the comment above — "Acme", then "ACME", then "acme" —
        // was unreachable and a name could never be corrected for drifting down.
        const shapes = new Map();
        for (const occurrence of occurrences) {
            const list = shapes.get(occurrence.value) ?? [];
            list.push(occurrence);
            shapes.set(occurrence.value, list);
        }
        if (shapes.size < 2)
            continue;
        const ranked = [...shapes.entries()].sort((left, right) => right[1].length - left[1].length);
        const [keepShape, keepEntries] = ranked[0];
        const [flagShape, flagEntries] = ranked[1];
        if (keepEntries.length <= flagEntries.length)
            continue;
        for (const occurrence of flagEntries) {
            if (!isFree(occurrence.start, occurrence.end))
                continue;
            claim(occurrence.start, occurrence.end);
            pushIssue(issues, makeIssue("consistency-capitalisation", occurrence.start, occurrence.end, occurrence.value, keepShape, "consistency", "low", "Capitalisation drifts on the same name", `This name appears as “${keepShape}” ${keepEntries.length} times and as “${flagShape}” ${flagEntries.length === 1 ? "once" : `${flagEntries.length} times`} in this draft. The capitalisation is noticed before the name itself.`, 0.72, preferences));
        }
    }
    return issues;
}
const OBJECTIVE_CATEGORIES = new Set(["spelling", "grammar", "punctuation", "capitalization"]);
const STYLE_RULE_PREFIXES = ["style-", "punctuation-oxford-comma"];
/**
 * Base caps for a short draft. These are floors, not limits: the budget grows
 * with the document (see `densityCapsFor`) so a long draft is never starved of
 * its most important findings just because it is long.
 */
const SUGGESTION_DENSITY_CAPS = {
    "fix-first": 12,
    improve: 8,
    optional: 5,
};
/** Opening held-back findings may grow the list to this many times the budget. */
const FORCED_TOTAL_MULTIPLE = 2;
/** ...and never past this many, however long the document. */
const FORCED_TOTAL_CEILING = 60;
/**
 * Per 1,000 words each tier is allowed this many displayed suggestions.
 *
 * The original product shipped absolute caps (12/8/5) for every document. That
 * made the assistant actively worse on long drafts: at a constant error rate a
 * 1,700-word document showed the writer exactly one suggestion and hid the
 * other 119 with no way to see them. Scaling the budget by length keeps the
 * list focused on a note while never hiding more than roughly this share of a
 * draft's findings.
 */
const SUGGESTION_DENSITY_PER_THOUSAND_WORDS = {
    "fix-first": 14,
    improve: 9,
    optional: 5,
};
/**
 * How many findings per rule family to show, scaled by document length. The
 * base numbers suit a short note; a long draft needs more instances of a real
 * problem to be actionable, otherwise the writer fixes one and hits three more.
 */
const PER_RULE_CAPS = {
    objective: 10,
    clarity: 5,
    style: 3,
};
/**
 * Scale a per-draft cap by document length. Short documents keep the tuned base
 * values; longer ones gain capacity roughly in step with their word count, with
 * a ceiling so an enormous document still presents a reviewable list.
 */
function scaleCap(base, words, perThousand, maxMultiple = 8) {
    if (!Number.isFinite(words) || words <= 0)
        return base;
    const multiple = Math.max(1, Math.min(maxMultiple, words / 250));
    return Math.min(Math.round(base * multiple), Math.max(base, Math.round((perThousand * words) / 1000)));
}
/** The tier caps appropriate to a document of this length. */
function densityCapsFor(words) {
    return {
        "fix-first": scaleCap(SUGGESTION_DENSITY_CAPS["fix-first"], words, SUGGESTION_DENSITY_PER_THOUSAND_WORDS["fix-first"]),
        improve: scaleCap(SUGGESTION_DENSITY_CAPS.improve, words, SUGGESTION_DENSITY_PER_THOUSAND_WORDS.improve),
        optional: scaleCap(SUGGESTION_DENSITY_CAPS.optional, words, SUGGESTION_DENSITY_PER_THOUSAND_WORDS.optional),
    };
}
/**
 * The most findings the review list will hold once the writer starts opening
 * held-back ones.
 *
 * Forced findings bypass their tier's budget by design, so without a ceiling on
 * the total a writer who opens every held-back finding dismantles the density
 * cap: 40 opened findings took a 14-card list to 54. This keeps "reach the
 * rest" from becoming "show everything" while still letting the writer pull in
 * more than the default budget allows — it is a generous ceiling, not the cap.
 */
function forcedTotal(caps, words) {
    const sum = caps["fix-first"] + caps.improve + caps.optional;
    return Math.max(sum, Math.min(sum * FORCED_TOTAL_MULTIPLE, FORCED_TOTAL_CEILING + Math.round(words / 250)));
}
/**
 * The tier caps appropriate to this register, not just this length.
 *
 * The held-out blind corpus showed what length alone cannot express: on casual
 * writing the dominant findings are `capitalization-sentence-start` (20) and
 * `punctuation-missing-terminal` (11) on clean text. Both rules are individually
 * correct — a lowercase sentence start IS a lowercase sentence start — but in
 * chat register they fire on almost every line by construction, and a list that
 * corrects the register itself rather than the writing is nagging, not editing.
 *
 * Scaling the *objective* tier down for casual writing is the same trade the
 * relevance weights already make per-finding (0.25 / 0.3 there), promoted to the
 * budget the writer actually sees. Formal and technical registers are untouched,
 * so this cannot regress the writing the tuned corpus covers.
 */
function registerDensityScale(goals) {
    const audience = goals?.audience ?? "general";
    const tone = goals?.tone ?? "professional";
    const intent = goals?.intent ?? "inform";
    if (audience === "casual" || tone === "casual")
        return 0.6;
    // A story tolerates fragments and relaxed punctuation as a rhythm choice.
    if (intent === "story")
        return 0.8;
    return 1;
}
/**
 * Per-rule caps appropriate to a document of this length. The base numbers suit
 * a short note; a long draft needs more instances of a real problem to be
 * actionable, otherwise the writer fixes one and hits three more. A high
 * ceiling is safe here because the same pattern still groups into one card with
 * a count, so the list stays compact while the writer learns the true scale.
 */
function perRuleCapsFor(words) {
    return {
        objective: scaleCap(PER_RULE_CAPS.objective, words, PER_RULE_CAPS.objective * 2.4, 10),
        clarity: scaleCap(PER_RULE_CAPS.clarity, words, PER_RULE_CAPS.clarity * 2.6, 12),
        style: scaleCap(PER_RULE_CAPS.style, words, PER_RULE_CAPS.style * 3.0, 14),
    };
}
const LOW_CONFIDENCE_STYLE_THRESHOLD = 0.7;
const REGISTER_MISMATCH_THRESHOLD = 0.35;
const NEAR_DISMISSAL_CHARS = 240;
const NEAR_DISMISSAL_CHARS_PER_WORD = 0.5;
const NEAR_DISMISSAL_MAX_CHARS = 2500;
function classifyIssueKind(issue) {
    if (STYLE_RULE_PREFIXES.some((prefix) => issue.ruleId.startsWith(prefix)))
        return "style";
    if (issue.category === "tone" || issue.category === "formality" || issue.category === "passive voice")
        return "style";
    if (OBJECTIVE_CATEGORIES.has(issue.category)) {
        return issue.ruleId === "dialect-spelling" ? "clarity" : "objective";
    }
    return "clarity";
}
/**
 * The advice a rule represents, in one key. Many findings share a cause:
 * every "wordiness-*" rule is the same kind of advice about tightening phrases,
 * so turning off that type turns the whole family off at once.
 */
function ruleFamily(ruleId) {
    if (ruleId.startsWith("wordiness-"))
        return "wordiness";
    if (ruleId.startsWith("style-cliche-"))
        return "cliche";
    if (ruleId.startsWith("grammar-confused-"))
        return "confused-word";
    return ruleId;
}
/**
 * How relevant the finding is to the register the writer selected. Casual
 * writing tolerates fragments and relaxed punctuation, academic writing prizes
 * precision over style nits, technical writing must not have valid terminology
 * corrected, and storytelling gets fewer prescriptive style corrections.
 */
function registerRelevance(issue, kind, goals) {
    const family = ruleFamily(issue.ruleId);
    const audience = goals?.audience ?? "general";
    const intent = goals?.intent ?? "inform";
    const tone = goals?.tone ?? "professional";
    if (kind === "objective") {
        if (audience === "casual" || tone === "casual") {
            if (family === "capitalization-sentence-start")
                return 0.25;
            if (family === "punctuation-missing-terminal")
                return 0.3;
            if (family === "punctuation-repeated")
                return 0.45;
        }
        if (audience === "technical" && family === "spelling-lexicon")
            return 0.55;
        return 1;
    }
    if (kind === "clarity") {
        if (family === "structure-fragment") {
            return audience === "casual" || tone === "casual" || intent === "story" ? 0.3 : 0.6;
        }
        if (family === "clarity-vague-word") {
            return audience === "academic" ? 1 : audience === "technical" ? 0.6 : audience === "casual" ? 0.55 : 0.8;
        }
        if (family === "wordiness") {
            return audience === "professional" || audience === "academic" ? 1 : audience === "casual" ? 0.6 : 0.85;
        }
        if (family === "structure-long-sentence") {
            return intent === "story" ? 0.5 : audience === "casual" ? 0.5 : 0.85;
        }
        if (family === "conciseness-filler") {
            // In casual writing and email, "just"/"basically" carry tone rather than
            // padding: flagging them there is nagging, not editing.
            return audience === "casual" || tone === "casual" ? 0.25 : intent === "story" ? 0.5 : 0.9;
        }
        return 0.85;
    }
    // Style findings are preferences. Registers that lean expressive get fewer of them.
    if (family === "style-passive-voice") {
        return audience === "academic" ? 0.55 : intent === "story" ? 0.5 : audience === "professional" ? 0.7 : 0.6;
    }
    if (family === "cliche")
        return audience === "academic" ? 0.7 : intent === "story" ? 0.5 : 0.65;
    if (family === "style-intensifier") {
        // "Very good" in a school assignment or casual message is voice, not noise.
        return audience === "casual" || tone === "casual" ? 0.3 : audience === "academic" ? 0.55 : 0.6;
    }
    if (family === "style-contractions")
        return tone === "formal" ? 0.9 : 0.5;
    if (family === "punctuation-oxford-comma")
        return audience === "casual" ? 0.35 : 0.6;
    return 0.65;
}
/**
 * Find the sentence containing a span without scanning every sentence.
 *
 * Sentence spans are ordered and non-overlapping, so a binary search turns the
 * old O(issues x sentences) scan into O(issues log sentences). On a long draft
 * with hundreds of findings that difference is the whole analysis budget.
 */
function findSentence(sentences, start, end) {
    if (sentences.length === 0)
        return undefined;
    let low = 0;
    let high = sentences.length - 1;
    while (low <= high) {
        const mid = (low + high) >> 1;
        const span = sentences[mid];
        if (end <= span.start)
            high = mid - 1;
        else if (start >= span.end)
            low = mid + 1;
        else
            return span;
    }
    // A span that straddles a boundary still belongs to the sentence it starts in.
    return start >= sentences[high]?.start ? sentences[high] : sentences[low];
}
function contextRelevance(issue, kind, goals, document) {
    let relevance = registerRelevance(issue, kind, goals);
    const sentence = findSentence(document.sentences, issue.start, issue.end);
    if (sentence && sentence.tokens.length <= 4 && kind !== "objective")
        relevance *= 0.85;
    return Math.max(0, Math.min(1, relevance));
}
function issueImpact(issue, kind, document) {
    const severity = issue.severity === "high" ? 0.9 : issue.severity === "medium" ? 0.6 : 0.35;
    const categoryWeight = kind === "objective" ? 1 : kind === "clarity" ? 0.8 : 0.45;
    let impact = severity * categoryWeight;
    if (ruleFamily(issue.ruleId) === "structure-long-sentence") {
        const sentence = findSentence(document.sentences, issue.start, issue.end);
        if (sentence)
            impact = Math.min(0.9, 0.3 + Math.max(0, sentence.tokens.length - 32) * 0.02);
    }
    return Math.max(0, Math.min(1, impact));
}
function assignTier(kind, issue, relevance, impact) {
    if (kind === "objective" && issue.confidence >= 0.9 && issue.severity !== "low")
        return "fix-first";
    if (kind === "style")
        return "optional";
    if (kind === "clarity" && relevance >= 0.55 && impact >= 0.45)
        return "improve";
    if (kind === "objective")
        return relevance >= 0.5 ? "fix-first" : "optional";
    return "optional";
}
function tierWeight(tier) {
    return tier === "fix-first" ? 3 : tier === "improve" ? 2 : 1;
}
function reasonCodesFor(kind, tier, issue, relevance) {
    const codes = [`kind:${kind}`, `tier:${tier}`];
    if (issue.confidence >= 0.9)
        codes.push("high-confidence");
    if (relevance < 0.6)
        codes.push("register-dampened");
    return codes;
}
function emptyReport() {
    return {
        rawCount: 0,
        displayedCount: 0,
        suppressedCount: 0,
        groupedCount: 0,
        byTier: { "fix-first": 0, improve: 0, optional: 0 },
        byCategory: {},
        suppressedByRule: [],
    };
}
function groupKey(issue) {
    return `${issue.ruleId}\u0000${issue.original.trim().toLocaleLowerCase()}`;
}
/**
 * Evaluate detected findings against context and return only what a writer
 * should see, ranked, with the noise accounted for in the report.
 */
function prioritiseSuggestions(issues, options = {}) {
    // Materialise once: `dismissed` is typed as an Iterable and may be a one-shot
    // generator. Spreading it twice would silently drop every dismissal.
    const dismissed = [...(options.dismissed ?? [])];
    // The dashboard calls this with an empty issue list on first render, before
    // analysis has run. There is nothing to rank, so parsing the whole draft here
    // was pure first-paint work. Return an empty result without a parse.
    if (issues.length === 0 && dismissed.length === 0) {
        return { displayed: [], suppressed: [], report: emptyReport() };
    }
    const document = options.document ?? parseDocument(options.text ?? issues.map((issue) => issue.original).join(" "));
    const preferences = options.preferences;
    const noise = options.ruleDismissalCounts ?? {};
    const suppressed = [];
    const report = emptyReport();
    report.rawCount = issues.length;
    const ruleOff = new Set((preferences?.ignoredRuleIds ?? []).map((id) => ruleFamily(id)));
    const ruleReduced = new Set((preferences?.reducedRuleIds ?? []).map((id) => ruleFamily(id)));
    /**
     * Dismissals indexed by rule and by the normalised text they covered.
     *
     * The previous implementation compared every finding against every dismissal
     * on every pass. Writers accumulate dismissals over a session, and analysis
     * reruns on each edit, so this was quadratic in the two things that grow most
     * during a long writing session. Two indexes make it linear.
     */
    const dismissalByRule = new Map();
    const dismissalByText = new Map();
    for (const entry of dismissed) {
        const byRule = dismissalByRule.get(entry.ruleId);
        if (byRule)
            byRule.push(entry);
        else
            dismissalByRule.set(entry.ruleId, [entry]);
        const textKey = entry.normalisedFingerprint
            ?? fingerprintText(normaliseDismissalText(entry.original ?? ""));
        const byText = dismissalByText.get(textKey);
        if (byText)
            byText.push(entry);
        else
            dismissalByText.set(textKey, [entry]);
    }
    // How far a finding may move before its dismissal stops applying to it.
    //
    // Dismissals are stored with character offsets, and analysis reruns on every
    // edit, so anything the writer does above a dismissed finding pushes it down
    // the document. A flat 240-character window is generous in a short note and
    // almost nothing in a long draft: rewrite a paragraph near the top and every
    // dismissal below it was forgotten, and the writer was shown again the things
    // they had already said no to. The window now grows with the draft, still
    // bounded so one dismissal cannot swallow the rest of the document.
    const dismissalSlack = Math.max(NEAR_DISMISSAL_CHARS, Math.min(NEAR_DISMISSAL_MAX_CHARS, document.tokens.length * NEAR_DISMISSAL_CHARS_PER_WORD));
    const isDismissalNear = (issue) => {
        const live = options.anchorFor?.(issue);
        const anchored = (entry) => entry.before !== undefined
            && entry.after !== undefined
            && live !== undefined
            && anchorMatches(live.before, entry.before, "before")
            && anchorMatches(live.after, entry.after, "after");
        const sameText = (entry) => entry.originalFingerprint
            ? entry.originalFingerprint === fingerprintText(issue.original)
            : entry.original === issue.original;
        const exact = dismissalByRule.get(issue.ruleId);
        if (exact) {
            for (const entry of exact) {
                if (entry.start === issue.start && entry.end === issue.end && sameText(entry))
                    return true;
                if (anchored(entry))
                    return true;
            }
        }
        const similar = dismissalByText.get(fingerprintText(normaliseDismissalText(issue.original)));
        if (!similar)
            return false;
        for (const entry of similar) {
            if (anchored(entry))
                return true;
            if (issue.start >= entry.start - dismissalSlack && issue.start <= entry.end + dismissalSlack)
                return true;
        }
        return false;
    };
    const candidates = [];
    // Findings the writer opened out of the held-back list. They still pass
    // through the whole classifier — the point is that they are not suppressed
    // afterwards, so the override is applied at the two places findings leave the
    // pipeline rather than short-circuiting classification.
    const alwaysShown = new Set(options.alwaysDisplay ?? []);
    for (const issue of issues) {
        const kind = classifyIssueKind(issue);
        const family = ruleFamily(issue.ruleId);
        if (ruleOff.has(family) && !alwaysShown.has(issue.id)) {
            suppressed.push({ issue, reason: "rule-off" });
            continue;
        }
        const nearDismissal = isDismissalNear(issue);
        if (nearDismissal && !alwaysShown.has(issue.id)) {
            suppressed.push({ issue, reason: "near-dismissal" });
            continue;
        }
        const relevance = contextRelevance(issue, kind, options.goals, document);
        if (relevance < REGISTER_MISMATCH_THRESHOLD) {
            suppressed.push({ issue, reason: "register-mismatch" });
            continue;
        }
        const impact = issueImpact(issue, kind, document);
        if (!alwaysShown.has(issue.id)
            && kind !== "objective"
            && issue.confidence < LOW_CONFIDENCE_STYLE_THRESHOLD
            && impact < 0.5) {
            suppressed.push({ issue, reason: "low-confidence-style" });
            continue;
        }
        const tier = assignTier(kind, issue, relevance, impact);
        const noisePenalty = Math.min(1.5, (noise[issue.ruleId] ?? 0) * 0.35);
        const profileAdjustment = (options.rankAdjustments ?? [])
            .filter((adjustment) => adjustment.family === family)
            .reduce((total, adjustment) => total + adjustment.rankDelta, 0);
        const rank = tierWeight(tier) * 2 + issue.confidence * 2 + relevance * 1.5 + impact * 1.5 - noisePenalty + profileAdjustment;
        candidates.push({
            issue,
            kind,
            relevance,
            impact,
            tier,
            rank,
            reasonCodes: reasonCodesFor(kind, tier, issue, relevance),
            groupedIds: [],
            groupedCount: 0,
        });
    }
    // Fold repeated patterns into suggestions. The same rule on the same word is
    // one piece of advice, not one piece per occurrence — but on a long draft a
    // single card is not enough to work from, because the writer cannot find the
    // other 47 occurrences without a list. So a repeated pattern keeps its single
    // best instance *and* as many further instances as the draft has room for.
    // Each remaining instance still carries its own location and text, so it is a
    // real, jumpable suggestion rather than a number.
    const groups = new Map();
    for (const candidate of candidates) {
        const key = groupKey(candidate.issue);
        const bucket = groups.get(key);
        if (bucket)
            bucket.push(candidate);
        else
            groups.set(key, [candidate]);
    }
    const wordCount = document.tokens.length;
    // Each additional instance of a repeated pattern needs the same room in the
    // list as any other suggestion, so a long draft shows more of them rather
    // than hiding the pattern behind a single row.
    const repeatAllowance = Math.max(0, Math.min(12, Math.floor(wordCount / 180) - 1));
    const grouped = [];
    for (const bucket of groups.values()) {
        const [first, ...rest] = bucket.sort((left, right) => right.rank - left.rank);
        if (first.issue.ruleId === "spelling-common-typo" || first.issue.ruleId === "spelling-lexicon" || first.issue.ruleId === "consistency-preferred-term") {
            // Spelling and terminology findings are distinct locations of a genuine
            // mistake; each one is a separate fix, so keep them individually.
            grouped.push(...bucket.map((candidate) => ({ ...candidate })));
            continue;
        }
        const kept = rest.slice(0, repeatAllowance);
        const folded = rest.slice(repeatAllowance);
        const merged = {
            ...first,
            groupedIds: [...kept, ...folded].map((candidate) => candidate.issue.id),
            groupedCount: rest.length,
        };
        grouped.push(merged);
        // Kept instances stay visible in their own right.
        for (const candidate of kept) {
            grouped.push({ ...candidate, groupedCount: rest.length, groupedIds: [first.issue.id] });
        }
        for (const candidate of folded) {
            // A finding the writer opened out of the held-back list keeps its place
            // in the group: it was folded to keep the list reviewable, not because it
            // was judged wrong, so forcing it back is what makes that choice
            // reversible rather than final.
            if (alwaysShown.has(candidate.issue.id)) {
                grouped.push({ ...candidate, groupedCount: rest.length, groupedIds: [first.issue.id] });
                continue;
            }
            suppressed.push({ issue: candidate.issue, reason: "repeated-pattern" });
        }
        report.groupedCount += folded.length;
    }
    // A rule that keeps firing in one draft is offering the same advice again and
    // again. Show its strongest instances, then stop.
    grouped.sort((left, right) => right.rank - left.rank);
    const perRuleShown = new Map();
    const tierShown = { "fix-first": 0, improve: 0, optional: 0 };
    const displayed = [];
    const densityCaps = densityCapsFor(wordCount);
    const perRuleCaps = perRuleCapsFor(wordCount);
    // Casual and narrative registers get a smaller objective-tier budget, so the
    // list stops correcting the register itself. Applied to the tier cap only:
    // spelling and genuine grammar errors still appear, they are simply not
    // allowed to fill the whole review list.
    const registerScale = registerDensityScale(options.goals);
    if (registerScale < 1) {
        densityCaps["fix-first"] = Math.max(2, Math.floor(densityCaps["fix-first"] * registerScale));
        densityCaps.improve = Math.max(1, Math.floor(densityCaps.improve * registerScale));
    }
    // Index the profile adjustments once rather than re-filtering per candidate.
    const adjustmentsByFamily = new Map();
    for (const adjustment of options.rankAdjustments ?? []) {
        const bucket = adjustmentsByFamily.get(adjustment.family);
        if (bucket)
            bucket.push(adjustment);
        else
            adjustmentsByFamily.set(adjustment.family, [adjustment]);
    }
    const dampenedFamilies = new Set();
    for (const [family, adjustments] of adjustmentsByFamily) {
        if (adjustments.some((adjustment) => adjustment.rankDelta <= -0.8))
            dampenedFamilies.add(family);
    }
    for (const candidate of grouped) {
        const family = ruleFamily(candidate.issue.ruleId);
        // A family the writer repeatedly dismissed is dampened to one instance,
        // the same treatment as an explicit "Show fewer" — still visible, never nagging.
        const dampened = ruleReduced.has(family) || dampenedFamilies.has(family);
        const perRuleCap = dampened ? 1 : perRuleCaps[candidate.kind];
        const shown = perRuleShown.get(family) ?? 0;
        // The writer opened this one out of the held-back list, so it is displayed
        // whatever the budget says and does not consume a slot either: charging it
        // against the cap would evict a finding the writer never asked to hide.
        const forced = alwaysShown.has(candidate.issue.id);
        if (!forced && shown >= perRuleCap) {
            suppressed.push({ issue: candidate.issue, reason: dampened ? "rule-reduced" : "density-cap" });
            continue;
        }
        if (!forced && tierShown[candidate.tier] >= densityCaps[candidate.tier]) {
            suppressed.push({ issue: candidate.issue, reason: candidate.tier === "optional" && registerScale < 1 ? "register-budget" : "density-cap" });
            continue;
        }
        // A forced finding is displayed whatever the budget says, and it must not
        // consume a slot either. Charging it against the cap would evict a finding
        // the writer never asked to hide: opening one held-back finding would
        // silently remove a different one, so the visible count never grows and the
        // writer's action appears to do nothing.
        if (forced) {
            displayed.push({
                ...candidate.issue,
                tier: candidate.tier,
                kind: candidate.kind,
                rank: candidate.rank,
                contextRelevance: candidate.relevance,
                impact: candidate.impact,
                groupedCount: candidate.groupedCount,
                groupedIds: candidate.groupedIds,
                reasonCodes: candidate.reasonCodes,
                start: candidate.issue.start,
                end: candidate.issue.end,
            });
            continue;
        }
        perRuleShown.set(family, shown + 1);
        tierShown[candidate.tier] += 1;
        displayed.push({
            ...candidate.issue,
            tier: candidate.tier,
            kind: candidate.kind,
            rank: candidate.rank,
            contextRelevance: candidate.relevance,
            impact: candidate.impact,
            groupedCount: candidate.groupedCount,
            groupedIds: candidate.groupedIds,
            reasonCodes: candidate.reasonCodes,
        });
    }
    displayed.sort((left, right) => right.rank - left.rank || left.start - right.start);
    // Forced findings bypass their tier's budget, which is what makes opening one
    // out of the held-back list work at all. But it also means a writer who opens
    // every held-back finding dismantles the density cap entirely: 40 opened
    // findings took the review list from 14 cards to 54, which is precisely the
    // flood the caps exist to prevent. Bound the total instead of trusting the
    // override, so "reach the rest" never becomes "show everything".
    const forcedCap = forcedTotal(densityCaps, wordCount);
    if (displayed.length > forcedCap) {
        // Highest-ranked first, so the writer keeps the findings that matter most
        // and the overflow returns to the held-back list rather than vanishing.
        const kept = displayed.slice(0, forcedCap);
        const overflow = displayed.slice(forcedCap);
        for (const issue of overflow)
            suppressed.push({ issue, reason: "density-cap" });
        displayed.length = 0;
        displayed.push(...kept);
    }
    report.displayedCount = displayed.length;
    report.suppressedCount = suppressed.length;
    for (const issue of displayed) {
        report.byTier[issue.tier] += 1;
        report.byCategory[issue.category] = (report.byCategory[issue.category] ?? 0) + 1;
    }
    const ruleCounts = new Map();
    for (const entry of suppressed) {
        const counts = ruleCounts.get(entry.issue.ruleId) ?? { suppressed: 0, displayed: 0 };
        counts.suppressed += 1;
        ruleCounts.set(entry.issue.ruleId, counts);
    }
    for (const issue of displayed) {
        const counts = ruleCounts.get(issue.ruleId) ?? { suppressed: 0, displayed: 0 };
        counts.displayed += 1;
        ruleCounts.set(issue.ruleId, counts);
    }
    report.suppressedByRule = [...ruleCounts.entries()]
        .map(([ruleId, counts]) => ({ ruleId, ...counts }))
        .sort((left, right) => right.suppressed - left.suppressed || left.ruleId.localeCompare(right.ruleId));
    return { displayed, suppressed, report };
}
/**
 * Why a finding was held back, in the writer's own terms.
 *
 * Draftwise deliberately hides some findings so the list stays reviewable. That
 * trade is only honest if the writer can see what was hidden and why — a silent
 * omission reads as "there is nothing else wrong", which on a long draft is the
 * most misleading thing the product could say. These labels are returned with
 * the suppression data and rendered as an inspectable list.
 */
const SUPPRESSION_REASONS = {
    "rule-off": "You turned this check off",
    "rule-reduced": "You asked to see less of this",
    "density-cap": "More of this pattern than the list shows",
    "repeated-pattern": "The same pattern elsewhere in the draft",
    "register-mismatch": "Not relevant for your audience and tone",
    "near-dismissal": "You dismissed this one already",
    "low-confidence-style": "Low confidence for a style note",
    "register-budget": "Casual or narrative writing tolerates this; fewer were shown",
};
/** A one-line summary of what was held back and the main reasons for it. */
function describeSuppression(report) {
    if (!report.suppressedCount)
        return "Nothing was held back: every finding is in the list.";
    const top = report.suppressedByRule
        .filter((entry) => entry.suppressed > 0)
        .slice(0, 3)
        .map((entry) => `${entry.suppressed} × ${entry.ruleId.replace(/^[a-z]+-/, "")}`);
    const grouped = report.groupedCount ? `${report.groupedCount} folded into a repeated pattern` : "";
    const parts = [`${report.suppressedCount} finding${report.suppressedCount === 1 ? "" : "s"} held back`];
    if (top.length)
        parts.push(`most often ${top.join(", ")}`);
    if (grouped)
        parts.push(grouped);
    return `${parts.join(" · ")}. Open “Hidden findings” to see each one.`;
}
const PASSIVE_PARTICIPLE = String.raw `(?:\p{L}+ed|\p{L}*(?:aken|idden|iven|oken|olen|osen|rozen|ritten|roken|hosen|riven|oven|eaten|beaten|fallen|known|grown|shown|thrown|seen|gone|done|built|spent|sent|kept|left|lost|held|made|paid|said|sold|told|found|bound|ground|wound|lent|bent|felt|dealt|swept|crept))`;
const PASSIVE_VOICE_PATTERN = new RegExp(String.raw `\b(?:was|were|is|are|be|been|being)\s+(?:being\s+)?${PASSIVE_PARTICIPLE}\b`, "giu");
const STATIVE_ED_ADJECTIVES = new Set("red tired naked sacred beloved aged wicked learned crooked jagged ragged blessed cursed diseased supposed used pleased prepared concerned involved married unmarried talented gifted limited unlimited reserved content confident silent violent".split(" "));
function isPassiveMatch(match) {
    return !STATIVE_ED_ADJECTIVES.has(match[0].replace(/^\S+\s+/u, "").toLocaleLowerCase());
}
// Counts vowel groups the way /[aeiouy]{1,2}/gu did, without allocating a
// normalised string and a match array for every token.
function countSyllables(lower) {
    let end = lower.length;
    if (lower.endsWith("es"))
        end -= 2;
    else if (lower.endsWith("ed"))
        end -= 2;
    else if (lower.endsWith("e"))
        end -= 1;
    let groups = 0;
    let run = 0;
    for (let index = 0; index < end; index += 1) {
        const code = lower.charCodeAt(index);
        if (code === 97 || code === 101 || code === 105 || code === 111 || code === 117 || code === 121) {
            run += 1;
        }
        else {
            groups += (run + 1) >> 1;
            run = 0;
        }
    }
    groups += (run + 1) >> 1;
    return Math.max(1, groups);
}
function rankByCount(counts, limit = 8) {
    return [...counts.entries()]
        .filter(([, count]) => count > 1)
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .slice(0, limit)
        .map(([value, count]) => ({ value, count }));
}
/**
 * Hard ceiling on how many distinct bigrams are tracked.
 *
 * Every entry is a string plus a Map slot, so on a very long draft this is the
 * single largest allocation in the analysis. Past the ceiling, only bigrams
 * already being tracked keep counting; new ones are dropped. This bounds the
 * cost without changing results for documents of any realistic length, and a
 * phrase first seen after the ceiling simply is not counted a second time.
 */
const MAX_TRACKED_BIGRAMS = 20_000;
/**
 * Word pairs that repeat, restricted to pairs carrying at least one content
 * word.
 *
 * Counting every adjacent pair built a map of tens of thousands of entries on
 * a long draft — "of the", "in a", "it is" — and none of those is a repeated
 * phrase in any sense a writer would recognise. Requiring a content word keeps
 * the same useful results for a fraction of the memory, and makes the reported
 * phrases better advice.
 */
function repeatedPhraseCounts(sentences) {
    const counts = new Map();
    for (const sentence of sentences) {
        const tokens = sentence.tokens;
        for (let index = 0; index + 1 < tokens.length; index += 1) {
            const first = tokens[index].lower;
            const second = tokens[index + 1].lower;
            if (COMMON_WORDS.has(first) && COMMON_WORDS.has(second))
                continue;
            const key = `${first} ${second}`;
            if (!counts.has(key) && counts.size >= MAX_TRACKED_BIGRAMS)
                continue;
            counts.set(key, (counts.get(key) ?? 0) + 1);
        }
    }
    return counts;
}
function getWritingStats(text, document = parseDocument(text)) {
    const tokens = document.tokens;
    const sentences = document.sentences;
    const paragraphs = document.paragraphs.length;
    const sentenceLengths = document.sentenceLengths;
    const paragraphLengths = document.paragraphLengths;
    const words = tokens.length;
    const syllables = tokens.reduce((total, token) => total + countSyllables(token.lower), 0);
    const readability = words && sentences.length
        ? clamp(206.835 - 1.015 * (words / sentences.length) - 84.6 * (syllables / words))
        : 0;
    const repeatedPhrases = rankByCount(repeatedPhraseCounts(sentences));
    const repeatedCounts = new Map();
    const fillerCounts = new Map();
    const commonCounts = new Map();
    const vocabulary = new Set();
    let fillerWords = 0;
    for (const sentence of sentences) {
        for (const token of sentence.tokens) {
            const word = token.lower;
            vocabulary.add(word);
            if (FILLER_WORDS.has(word)) {
                fillerWords += 1;
                fillerCounts.set(word, (fillerCounts.get(word) ?? 0) + 1);
            }
            if (COMMON_WORDS.has(word))
                commonCounts.set(word, (commonCounts.get(word) ?? 0) + 1);
            else
                repeatedCounts.set(word, (repeatedCounts.get(word) ?? 0) + 1);
        }
    }
    const repeatedWords = rankByCount(repeatedCounts);
    const fillerWordFrequency = rankByCount(fillerCounts);
    const commonWords = rankByCount(commonCounts).slice(0, 8);
    const longest = sentences.reduce((current, sentence) => sentence.tokens.length > current.tokens.length ? sentence : current, { text: "", start: 0, end: 0, tokens: [] });
    // This statistic feeds the clarity score, so it must agree with the
    // passive-voice rule in style.ts. A bare -en suffix matched "are open" and
    // "is green", and a bare -ed suffix matched "was tired", inflating the
    // passive rate to 100% on clean prose and costing 12 clarity points.
    // Both the reported count and the percentage that feeds the clarity score
    // must use the same stative filter. Testing the raw pattern per sentence
    // counted "He was tired." as 100% passive even though the count above was 0,
    // costing clean prose 12 clarity points. A sentence is passive only when it
    // has at least one match that survives the filter.
    let passiveVoice = 0;
    for (const match of text.matchAll(PASSIVE_VOICE_PATTERN)) {
        if (isPassiveMatch(match))
            passiveVoice += 1;
    }
    let passiveVoiceSentences = 0;
    for (const sentence of sentences) {
        for (const match of sentence.text.matchAll(PASSIVE_VOICE_PATTERN)) {
            if (isPassiveMatch(match)) {
                passiveVoiceSentences += 1;
                break;
            }
        }
    }
    return {
        words,
        characters: text.length,
        sentences: sentences.length,
        paragraphs,
        readingTime: words ? Math.max(1, Math.ceil(words / 200)) : 0,
        readability,
        longSentences: sentenceLengths.filter((length) => length > 32).length,
        fillerWords,
        passiveVoice,
        passiveVoicePercentage: sentences.length ? Math.round((passiveVoiceSentences / sentences.length) * 100) : 0,
        averageSentenceLength: sentenceLengths.length ? Math.round((words / sentenceLengths.length) * 10) / 10 : 0,
        longestSentence: longest.text,
        sentenceLengths,
        paragraphLengths,
        vocabularyDiversity: words ? Math.round((vocabulary.size / words) * 100) / 100 : 0,
        repeatedWords,
        repeatedPhrases,
        fillerWordFrequency,
        commonWords,
    };
}
function inferTone(text, document = parseDocument(text)) {
    const words = document.tokens.map((token) => token.lower);
    const confident = words.filter((word) => ["clear", "strong", "will", "can", "decisive", "proven"].includes(word)).length;
    const cautious = words.filter((word) => ["might", "maybe", "perhaps", "could", "possibly", "uncertain"].includes(word)).length;
    const direct = words.filter((word) => ["we", "you", "your", "our"].includes(word)).length;
    const tone = [];
    if (confident > cautious)
        tone.push("confident");
    if (cautious > 0)
        tone.push("thoughtful");
    if (direct > 0)
        tone.push("direct");
    if (text.includes("!"))
        tone.push("energetic");
    return [...new Set(tone)].slice(0, 3).length ? [...new Set(tone)].slice(0, 3) : ["neutral"];
}
function scoreContribution(score, summary, signals) {
    return { score, summary, signals: signals.slice(0, 4) };
}
/**
 * Severity-and-confidence weight of the findings in a set of categories.
 *
 * Separated from the penalty itself so the penalty can decide how much weight
 * a finding carries at a given document length.
 */
function weightedIssueSum(issues, categories) {
    const categorySet = new Set(categories);
    return issues.reduce((total, issue) => {
        if (!categorySet.has(issue.category))
            return total;
        const severity = issue.severity === "high" ? 1.8 : issue.severity === "medium" ? 1.1 : 0.45;
        const confidence = Number.isFinite(issue.confidence) ? Math.max(0, Math.min(1, issue.confidence)) : 0.5;
        return total + severity * confidence;
    }, 0);
}
/**
 * How far a category's findings push its score down.
 *
 * The penalty is driven by the *rate* of findings, not their number. An earlier
 * version summed an absolute penalty per finding, which meant a long draft paid
 * for every word it contained: at a constant error rate, correctness fell from
 * 93 on a 170-word draft to 0 on a 3,400-word one and stayed pinned at 0 after
 * that, however much worse the writing became. Length-normalising makes a
 * score mean the same thing at 200 words and at 20,000.
 *
 * Rate alone is not enough, because a long document can hide a lot of work: 80
 * typos spread across 13,000 words is a modest *rate* and a great deal of
 * *work*. So the absolute count is compared as well and the harsher of the two
 * wins. A short draft with a handful of slips therefore still reads as nearly
 * clean, and a long one carrying hundreds of them does not read as fine.
 *
 * `halfPoint` is the rate, in weighted findings per 1,000 words, at which this
 * category has given up half of its `maxPenalty`.
 */
function issuePenalty(issues, categories, maxPenalty, words, halfPoint, absoluteHalfPoint = 250) {
    const weighted = weightedIssueSum(issues, categories);
    if (weighted <= 0 || words <= 0)
        return 0;
    const perThousand = weighted / (words / 1000);
    const byRate = perThousand / (perThousand + halfPoint);
    const byVolume = weighted / (weighted + absoluteHalfPoint);
    return maxPenalty * Math.max(byRate, byVolume);
}
/** The rate behind a score, so a dimension can explain itself in words. */
function findingsPerThousand(issues, categories, words) {
    if (words <= 0)
        return 0;
    return weightedIssueSum(issues, categories) / (words / 1000);
}
function goalAlignmentEstimate(text, stats, goals, document = parseDocument(text)) {
    if (!goals || !stats.words)
        return goals ? 60 : 0;
    const words = document.tokens.map((token) => token.lower);
    // Markers are matched on word boundaries and scored as a *rate*.
    //
    // Two things were wrong before. Matching was plain substring, so the inform
    // intent was satisfied by "is" sitting inside "this", "his" or "decision" —
    // the dimension scored full marks on almost any English sentence. And scoring
    // counted whether a marker appeared *anywhere*, so once a draft ran past a
    // few hundred words every marker had appeared somewhere and the estimate
    // stopped telling one long draft from another. A rate per 1,000 words holds
    // its meaning at any length.
    const markerRate = (markers) => {
        let hits = 0;
        for (const marker of markers) {
            const escaped = marker.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/gu, "\\s+");
            hits += (text.match(new RegExp(`\\b${escaped}\\b`, "giu")) ?? []).length;
        }
        return hits / (stats.words / 1000);
    };
    const audienceMarkers = {
        academic: ["research", "evidence", "study", "analysis", "method", "findings", "citation"],
        professional: ["project", "client", "team", "recommend", "next step", "deliver", "decision"],
        technical: ["system", "data", "api", "function", "configuration", "implementation", "test", "code"],
        casual: ["you", "we", "feel", "really", "thanks", "can't", "won't"],
        general: ["because", "example", "help", "important", "should", "can"],
    };
    const intentMarkers = {
        inform: ["is", "are", "fact", "according", "includes"],
        explain: ["because", "means", "example", "how", "why", "therefore"],
        persuade: ["should", "recommend", "benefit", "need", "best", "must"],
        describe: ["looks", "contains", "shows", "appears", "located", "includes"],
        story: ["then", "suddenly", "before", "after", "felt", "said", "walked"],
    };
    const toneMarkers = {
        neutral: ["may", "can", "typically", "usually"],
        confident: ["will", "can", "proven", "clear", "recommend"],
        friendly: ["you", "we", "help", "thanks", "please"],
        professional: ["recommend", "project", "review", "next step", "available"],
        formal: ["therefore", "however", "shall", "regarding", "accordingly"],
        casual: ["really", "just", "we", "you", "can't", "won't"],
    };
    const evidenceMarkers = ["evidence", "data", "source", "citation", "finding", "result", "research"];
    const explanationMarkers = ["because", "means", "example", "how", "why", "therefore", "explain"];
    const persuasionMarkers = ["should", "recommend", "benefit", "need", "best", "must", "support"];
    const narrativeMarkers = ["then", "suddenly", "before", "after", "felt", "said", "walked", "story"];
    const terminology = new Set(["api", "system", "data", "method", "model", "function", "configuration", "implementation", "test", "code", "evidence", "citation"]);
    const audience = Math.min(24, markerRate(audienceMarkers[goals.audience]) * 1.2);
    const intentMarkersForGoal = goals.intent === "inform" ? intentMarkers.inform.concat(evidenceMarkers) : goals.intent === "explain" ? intentMarkers.explain.concat(explanationMarkers) : goals.intent === "persuade" ? intentMarkers.persuade.concat(persuasionMarkers) : goals.intent === "story" ? intentMarkers.story.concat(narrativeMarkers) : intentMarkers.describe;
    const intent = Math.min(24, markerRate(intentMarkersForGoal) * 1);
    const tone = Math.min(24, markerRate(toneMarkers[goals.tone]) * 1.2);
    const sentenceMidpoint = { academic: 24, professional: 18, technical: 20, casual: 13, general: 17 };
    const sentenceFit = Math.max(0, 10 - Math.abs(stats.averageSentenceLength - sentenceMidpoint[goals.audience]) * 0.55);
    const terminologyDensity = words.filter((word) => terminology.has(word)).length / Math.max(1, words.length);
    const terminologyFit = goals.audience === "technical" ? Math.min(7, terminologyDensity * 100) : goals.audience === "academic" ? Math.min(5, terminologyDensity * 65) : Math.max(0, 3 - terminologyDensity * 12);
    const directWords = words.filter((word) => ["you", "your", "we", "our", "us"].includes(word)).length;
    const directness = directWords / Math.max(1, words.length);
    const directAddressFit = ["casual", "general"].includes(goals.audience) || ["friendly", "casual"].includes(goals.tone) ? Math.min(6, directness * 100) : Math.max(0, 3 - directness * 8);
    const contractionCount = words.filter((word) => word.includes("'") || word.includes("’")).length;
    const contractionFit = ["casual", "friendly"].includes(goals.tone) ? Math.min(4, contractionCount * 0.8) : ["formal", "professional"].includes(goals.tone) ? Math.max(-5, -contractionCount * 0.8) : 0;
    const formalityPenalty = goals.tone === "formal" && stats.fillerWords ? Math.min(12, stats.fillerWords * 2) : 0;
    return clamp(42 + audience + intent + tone + sentenceFit + terminologyFit + directAddressFit + contractionFit - formalityPenalty);
}
function engagementEstimate(text, stats, document = parseDocument(text)) {
    if (!stats.words)
        return 0;
    const words = document.tokens.map((token) => token.lower);
    const directWords = words.filter((word) => ["you", "your", "we", "our", "us"].includes(word)).length;
    const directness = Math.min(15, (directWords / Math.max(1, stats.words)) * 100);
    const sentenceVariety = Math.min(10, new Set(stats.sentenceLengths).size * 1.5);
    const questions = (text.match(/[?]/gu) ?? []).length;
    const activeSignal = Math.max(0, 8 - stats.passiveVoicePercentage * 0.08);
    const repetitionPenalty = Math.min(12, stats.repeatedWords.length * 1.5);
    return clamp(54 + directness + Math.min(15, stats.vocabularyDiversity * 24) + sentenceVariety + Math.min(8, questions * 2) + activeSignal - repetitionPenalty);
}
/**
 * Target Flesch bands for the writer's chosen reading level.
 *
 * These are guidance bands, not a new score: the existing readability number
 * stays exactly as it was. A reader-targeted editor lets a writer say who the
 * draft is for and then tells them whether the text sits in the expected band;
 * an easier or harder result is information, never a correctness failure.
 */
const READING_LEVEL_BANDS = {
    accessible: { min: 70, max: 100 },
    default: { min: 60, max: 85 },
    technical: { min: 30, max: 70 },
};
function readingLevelGuidance(level, readability) {
    if (!level)
        return null;
    const band = READING_LEVEL_BANDS[level];
    if (readability >= band.min && readability <= band.max)
        return `Within your ${level} reading target (${band.min}-${band.max}).`;
    const direction = readability < band.min ? "easier than" : "harder than";
    return `Reading ease is ${direction} your ${level} target (${band.min}-${band.max}).`;
}
function scoreWriting(stats, issues, goals, text = "", document) {
    const high = issues.filter((item) => item.severity === "high").length;
    const hasText = stats.words > 0;
    const objectiveCategories = ["spelling", "grammar", "punctuation", "capitalization"];
    const objectiveRate = findingsPerThousand(issues, objectiveCategories, stats.words);
    const correctness = hasText ? clamp(100 - issuePenalty(issues, objectiveCategories, 58, stats.words, 21)) : 0;
    const clarity = hasText ? clamp(96 - issuePenalty(issues, ["clarity", "sentence structure", "passive voice"], 34, stats.words, 26) - Math.max(0, stats.averageSentenceLength - 24) * 1.3 - stats.passiveVoicePercentage * 0.12) : 0;
    const conciseness = hasText ? clamp(98 - issuePenalty(issues, ["conciseness", "repetition", "word choice"], 30, stats.words, 30) - (stats.fillerWords / Math.max(1, stats.words)) * 180) : 0;
    const readabilityBase = Number.isFinite(stats.readability) ? stats.readability : (hasText ? 65 : 0);
    const readability = hasText ? clamp(readabilityBase) : 0;
    const readingGuidance = readingLevelGuidance(goals?.readingLevel, readability);
    const analysedDocument = document ?? parseDocument(text);
    const engagement = engagementEstimate(text, stats, analysedDocument);
    const consistencyCategories = ["consistency", "spelling", "capitalization"];
    const consistency = hasText ? clamp(100 - issuePenalty(issues, consistencyCategories, 40, stats.words, 24) - Math.min(20, stats.repeatedWords.length * 1.4)) : 0;
    const goalAlignment = goalAlignmentEstimate(text, stats, goals, analysedDocument);
    const directWords = analysedDocument.tokens.filter((token) => ["you", "your", "we", "our", "us"].includes(token.lower)).length;
    const breakdown = {
        correctness: scoreContribution(correctness, "Based on the rate of grammar, spelling, punctuation, and capitalization findings per 1,000 words, so a long draft is not penalised for being long.", [`${objectiveRate.toFixed(1)} objective findings per 1,000 words`, `${high} high-severity issue${high === 1 ? "" : "s"}`]),
        clarity: scoreContribution(clarity, "Reflects sentence structure, vague wording, passive voice, and sentence length.", [`${stats.longSentences} long sentence${stats.longSentences === 1 ? "" : "s"}`, `${stats.passiveVoicePercentage}% passive-voice estimate`]),
        conciseness: scoreContribution(conciseness, "Reflects filler words, wordiness, redundant phrases, and repetition; document length alone is not penalised.", [`${stats.fillerWords} filler-word finding${stats.fillerWords === 1 ? "" : "s"}`, `${stats.repeatedPhrases.length} repeated phrase pattern${stats.repeatedPhrases.length === 1 ? "" : "s"}`]),
        readability: scoreContribution(readability, "A transparent Flesch-style estimate, not an objective measure of quality. A reading-level goal adds guidance only; it never changes the score.", [
            ...(readingGuidance ? [readingGuidance] : []),
            `Average sentence length: ${stats.averageSentenceLength || 0} words`,
            `Vocabulary diversity: ${Math.round(stats.vocabularyDiversity * 100)}%`,
        ]),
        engagement: scoreContribution(engagement, "An estimate from whole-document directness, sentence variety, vocabulary variety, questions, and active-voice signals.", [`${Math.round((directWords / Math.max(1, stats.words)) * 100)}% direct-address words`, `${new Set(stats.sentenceLengths).size} sentence-length patterns`]),
        consistency: scoreContribution(consistency, "Reflects dialect, preferred terminology, capitalization, spelling variants, and repeated vocabulary patterns.", [`${stats.repeatedWords.length} repeated vocabulary pattern${stats.repeatedWords.length === 1 ? "" : "s"}`, `${issues.filter((item) => item.category === "consistency").length} terminology finding${issues.filter((item) => item.category === "consistency").length === 1 ? "" : "s"}`]),
        goalAlignment: scoreContribution(goalAlignment, "A best-effort estimate using audience, intent, tone, sentence length, terminology, direct address, and evidence signals; it is not an objective judgement.", [goals ? `${goals.audience} audience` : "No goal selected", goals ? `${goals.intent} intent` : "No intent selected", goals ? `${goals.tone} tone` : "Neutral baseline", `Average sentence: ${stats.averageSentenceLength || 0} words`]),
    };
    const overall = hasText ? clamp(correctness * 0.29 + clarity * 0.17 + conciseness * 0.14 + readability * 0.12 + engagement * 0.1 + consistency * 0.1 + goalAlignment * 0.08) : 0;
    return { correctness, clarity, conciseness, readability, engagement, consistency, goalAlignment, overall, grammar: correctness, breakdown };
}
const categoryColors = {
    spelling: "#e25d70",
    grammar: "#ef9f55",
    punctuation: "#8b78e6",
    clarity: "#4a9a9d",
    conciseness: "#d8944a",
    "word choice": "#3e87c7",
    repetition: "#d46191",
    tone: "#7b6fd2",
    formality: "#4e879c",
    readability: "#4e879c",
    fluency: "#4e879c",
    "passive voice": "#b5794e",
    "sentence structure": "#7a9d5e",
    consistency: "#6a8f68",
    capitalization: "#bf7a42",
};
function mergeWritingIssues(issues) {
    // Callers merge retained history with recalculated findings, and a document
    // with no previous analysis legitimately produces an empty or absent list.
    // Returning [] keeps a missing input from throwing inside the merge.
    return Array.isArray(issues) ? mergeAnalysisIssues(issues) : [];
}
/**
 * Rules whose answer depends on the whole document, not on a local slice:
 * repeated openings hundreds of characters apart, paragraph length, document
 * notes, goal-wide terminology and spelling-variant consistency. An incremental
 * pass must NOT derive these from its ~640-char window, or it reports findings
 * the full analysis would suppress (and vice versa) for the same text.
 */
const DOCUMENT_WIDE_PREFIXES = ["repetition-", "structure-", "goal-", "consistency-"];
function isDocumentWideIssue(issue) {
    return DOCUMENT_WIDE_PREFIXES.some((prefix) => issue.ruleId.startsWith(prefix));
}
function localIssues(text, preferences, document, goals) {
    return [
        ...findSpelling(text, preferences, document),
        ...findConfusedWords(text, preferences),
        ...findReflexiveSubjects(text, preferences),
        ...findPrecisionGrammarIssues(text, preferences, document),
        ...findPunctuation(text, preferences),
        ...findCapitalization(text, preferences),
        ...findStyleIssues(text, preferences, document, goals),
        ...findStickySentences(document, preferences),
    ];
}
function documentWideIssues(text, preferences, document, goals) {
    return [
        ...findRepeatedWordsAndPhrases(text, preferences, document),
        ...findStructureIssues(text, preferences, document),
        ...findDocumentStructure(text, preferences, goals, document),
        ...findGoalTerminology(text, goals, preferences, document),
        // Runs last: it needs the whole document to tell a consistent choice from a
        // drifting one, and it never overlaps a span an earlier rule already claimed.
        ...findConsistencyIssues(text, preferences, document),
    ];
}
function analyzeLocally(text, options = {}, goals) {
    const startedAt = analysisNow();
    const preferences = mergePreferences(options);
    const document = analyzeDocument(text);
    // Markdown-aware: code fences, inline code and URLs are machine text that
    // prose rules must not touch, and list items are structured content.
    const protectedSpans = findProtectedSpans(text);
    const rawIssues = mergeWritingIssues([...localIssues(text, preferences, document, goals), ...documentWideIssues(text, preferences, document, goals)]);
    const issues = rawIssues.filter((issue) => {
        if (isInsideProtectedSpan(protectedSpans, issue.start, issue.end))
            return false;
        // Fragment and terminal-punctuation advice does not apply to bullets,
        // numbered steps or blockquotes: those are structured, not prose sentences.
        if (issue.ruleId === "structure-fragment" || issue.ruleId === "punctuation-missing-terminal") {
            return !isStructuredLineStart(text, issue.start);
        }
        return true;
    });
    const stats = getWritingStats(text, document);
    const diagnostics = createAnalysisDiagnostics(issues.length, startedAt, "local");
    // Return the parsed document so the suggestion layer can reuse it instead of
    // re-parsing the identical text a second time on every keystroke.
    return { issues, tone: inferTone(text, document), stats, scores: scoreWriting(stats, issues, goals, text, document), document, ...(diagnostics ? { diagnostics } : {}) };
}
/** Offset just past the last sentence break in `text.slice(0, limit)`, or 0 when there is none. */
function lastSentenceBreak(text, limit) {
    for (let index = limit - 1; index >= 0; index -= 1) {
        const char = text[index];
        if (char === "\n") {
            let end = index + 1;
            while (end < limit && /\s/u.test(text[end]))
                end += 1;
            return end;
        }
        if ((char === "." || char === "!" || char === "?" || char === "…") && index + 1 < limit && /\s/u.test(text[index + 1])) {
            let end = index + 1;
            while (end < limit && /\s/u.test(text[end]))
                end += 1;
            return end;
        }
    }
    return 0;
}
function expandLocalContext(text, start, end, contextWindow = 320) {
    const roughStart = Math.max(0, start - contextWindow);
    const roughEnd = Math.min(text.length, end + contextWindow);
    // Find the sentence break that opens the re-analysed region.
    //
    // When the window holds no break, the old fallback was `start - 320`, which
    // lands mid-word. A region that begins mid-sentence makes every `^`-anchored
    // rule fire on the slice boundary: a one-sentence draft produced a spurious
    // "n" -> "N" on the "n" inside "and", at an offset that pointed nowhere.
    //
    // So widen the search rather than trusting the window. A region that starts
    // at a real sentence boundary is the only start where `^` means anything.
    // The backward scan stops at the first break it meets instead of allocating
    // every break in the prefix on each keystroke.
    const left = lastSentenceBreak(text, roughStart);
    const safeStart = left > 0 ? left : lastSentenceBreak(text, start);
    const right = text.slice(roughEnd).match(/[.!?…](?:\s|$)|\n\s*/u);
    const safeEnd = right?.index !== undefined ? roughEnd + right.index + right[0].length : roughEnd;
    return { start: Math.min(safeStart, start), end: Math.max(Math.min(text.length, safeEnd), end) };
}
function detectChangedRange(previousText, nextText) {
    if (previousText === nextText)
        return null;
    let start = 0;
    while (start < previousText.length && start < nextText.length && previousText.charCodeAt(start) === nextText.charCodeAt(start))
        start += 1;
    let previousEnd = previousText.length;
    let end = nextText.length;
    while (previousEnd > start && end > start && previousText.charCodeAt(previousEnd - 1) === nextText.charCodeAt(end - 1)) {
        previousEnd -= 1;
        end -= 1;
    }
    return { start, end, previousEnd };
}
// A change covering more than this fraction of the document cannot benefit from
// incremental analysis: there is nothing outside the window worth retaining.
const INCREMENTAL_MAX_CHANGED_RATIO = 0.5;
// A window covering more than this fraction of the document leaves too little
// outside it to retain; the full analysis is cheaper than analysing the window
// and the whole document's document-wide rules.
const INCREMENTAL_MAX_REGION_RATIO = 0.8;
function analyzeLocallyIncremental(previousText, nextText, previousIssues, changedRange, options = {}, goals) {
    if (!changedRange || previousText === nextText)
        return analyzeLocally(nextText, options, goals);
    // When the edit touches most of the document — a wholesale paste, a document
    // switch, a replace-all — the incremental window can only re-analyse a few
    // hundred characters around the change and every finding outside it is
    // discarded as "unaffected" by retainUnaffectedIssues, even though the text
    // it used to match no longer exists. A writer who pasted a long draft was
    // shown two findings instead of twenty. Above this ratio, analyse the whole
    // document instead: the fast path is only worth taking when there is
    // genuinely something left to retain.
    const changedSpan = Math.max(changedRange.end - changedRange.start, changedRange.previousEnd - changedRange.start);
    if (nextText.length > 0 && changedSpan / nextText.length > INCREMENTAL_MAX_CHANGED_RATIO) {
        return analyzeLocally(nextText, options, goals);
    }
    const startedAt = analysisNow();
    const previousRegion = expandLocalContext(previousText, changedRange.start, changedRange.previousEnd);
    const nextRegion = expandLocalContext(nextText, changedRange.start, changedRange.end);
    // When the expanded window covers most of the document — a long draft with
    // no sentence break near the edit, or a change inside a single unpunctuated
    // block — the incremental path would re-analyse most of the text and still
    // pay for the full parse, document-wide rules and stats. A full analysis is
    // cheaper and produces the same result.
    if (nextText.length > 0 && (nextRegion.end - nextRegion.start) / nextText.length > INCREMENTAL_MAX_REGION_RATIO) {
        return analyzeLocally(nextText, options, goals);
    }
    const delta = nextText.length - previousText.length;
    const region = analyzeLocally(nextText.slice(nextRegion.start, nextRegion.end), options, goals);
    // Only local rules are trustworthy from a slice. Document-wide rules (repeated
    // openings, paragraph length, consistency) need the whole draft; they were
    // computed against a short window and would disagree with a full analysis.
    const recalculated = region.issues.filter((issue) => !isDocumentWideIssue(issue)).map((issue) => ({
        ...issue,
        id: createIssueId(issue.ruleId, issue.start + nextRegion.start, issue.end + nextRegion.start, issue.original),
        start: issue.start + nextRegion.start,
        end: issue.end + nextRegion.start,
    }));
    // Anything the region re-derived is already accounted for.
    const rederived = new Set(recalculated.map((issue) => `${issue.ruleId}\u0000${issue.original.toLowerCase()}`));
    const retained = previousIssues.filter((issue) => issue.source === "local" && !isDocumentWideIssue(issue)).flatMap((issue) => {
        // An issue overlapping the region was assumed to be re-derived there. It is
        // not always: a long sentence that starts well before the region cannot be
        // seen from a slice that begins later, so dropping it lost a real finding.
        // Keep the candidate and let the set above decide.
        const overlapsRegion = issue.start < previousRegion.end && issue.end > previousRegion.start;
        if (overlapsRegion && rederived.has(`${issue.ruleId}\u0000${issue.original.toLowerCase()}`))
            return [];
        const shift = issue.start >= previousRegion.end ? delta : 0;
        const start = issue.start + shift;
        const end = issue.end + shift;
        return start >= 0 && end <= nextText.length && nextText.slice(start, end) === issue.original
            ? [{ ...issue, id: createIssueId(issue.ruleId, start, end, issue.original), start, end }]
            : [];
    });
    // Recompute whole-draft rules on the full text, then merge once so overlap
    // resolution sees local and document-wide findings in the same pass — exactly
    // as analyzeLocally does. Without this, the two paths disagree for identical
    // text (repetition/consistency findings appear or vanish with an edit).
    const fullDocument = analyzeDocument(nextText);
    const fullProtectedSpans = findProtectedSpans(nextText);
    const freshDocumentWide = documentWideIssues(nextText, mergePreferences(options), fullDocument, goals)
        .filter((issue) => !isInsideProtectedSpan(fullProtectedSpans, issue.start, issue.end));
    const issues = mergeWritingIssues([...retained, ...recalculated, ...freshDocumentWide]);
    const document = fullDocument;
    const stats = getWritingStats(nextText, document);
    const diagnostics = createAnalysisDiagnostics(issues.length, startedAt, "incremental");
    // As with analyzeLocally, hand back the parsed document for downstream reuse.
    return { issues, tone: inferTone(nextText, document), stats, scores: scoreWriting(stats, issues, goals, nextText, document), document, ...(diagnostics ? { diagnostics } : {}) };
}
// Public surface preserved for the web app, the extension bundle, and the test suite.
// Document-level reasoning: an outline, themes, and editorial notes that scale
// with the draft. Entirely local - no provider, no network.
// NOTE: every re-export here must stay on a single line. The extension bundler
// strips re-exports with a line-anchored regex, so a multi-line `export type {`
// survives partially and emits a dangling CommonJS `exports` reference into the
// generated browser bundle.
// Goal-aware, contextual explanation. Local and deterministic.
// Document-wide consistency: only flags a form the writer used less often, and
// only when the document actually mixes variants.

return { WORD_PATTERN, analyzeDocument, analyzeLocally, analyzeLocallyIncremental, categoryColors, createAnalysisDiagnostics, detectChangedRange, getWritingStats, inferTone, mergeWritingIssues, parseDocument, prioritiseSuggestions, classifyIssueKind, ruleFamily, SUGGESTION_DENSITY_CAPS, scoreWriting, suggestSpelling, buildDocumentOutline, summariseDocument, buildExplanation, explainRanking, explainRelevance, buildAction, SUPPRESSION_REASONS, describeSuppression, expandContractions, isContraction };
})();
const DraftwiseProviderModule = (() => {
const { createAnalysisChunks, expandRangeToContext, mapChunkIssue, mergeAnalysisIssues } = DraftwiseAnalysisModule;
const { WORD_PATTERN, analyzeDocument, analyzeLocally, analyzeLocallyIncremental, categoryColors, createAnalysisDiagnostics, detectChangedRange, getWritingStats, inferTone, mergeWritingIssues, parseDocument, prioritiseSuggestions, classifyIssueKind, ruleFamily, SUGGESTION_DENSITY_CAPS, scoreWriting, suggestSpelling, buildDocumentOutline, summariseDocument, buildExplanation, explainRanking, explainRelevance, buildAction, SUPPRESSION_REASONS, describeSuppression, expandContractions, isContraction } = DraftwiseGrammarModule;

/**
 * Lightweight, dependency-free constants and error classes shared by the
 * provider adapter and its callers.
 *
 * These used to live in index.ts, which pulls in the whole local analysis
 * engine. The web app imports the constants on first paint (for settings
 * fingerprints and error checks) even when AI is off, so they are split out
 * here. index.ts re-exports them, preserving the public API and, crucially,
 * a single ProviderError class identity for `instanceof` checks.
 */
const PROVIDER_CONCURRENCY = 3;
const MAX_AI_CHUNKS_PER_ANALYSIS = 10;
const MAX_AI_CHARS_PER_ANALYSIS = 50_000;
const CLASSIFIER_MAX_EXCERPT_CHARS = 500;
const CLASSIFIER_MAX_BATCH_CHUNKS = 100;
const CLASSIFIER_BATCH_SIZES = [5, 10, 25, 50, 100];
const TRIAGE_LABEL_FORMULATIONS = {
    "semantic-v2": [
        "The local writing checks are sufficient; no semantic AI review is needed.",
        "A semantic AI writing review would likely find useful issues the local checks cannot reliably detect.",
    ],
    "direct-v1": [
        "Local writing checks are sufficient.",
        "Semantic AI review would likely add useful feedback.",
    ],
    "explicit-v1": [
        "No additional semantic review is needed beyond the local writing checks.",
        "A semantic writing model would likely identify useful issues the local checks cannot reliably detect.",
    ],
    "compact-v1": [
        "Local checks are enough for this passage.",
        "An AI writing review would likely add useful feedback.",
    ],
};
const TRIAGE_LABEL_FORMULATION_ID = "semantic-v2";
const CLASSIFIER_TRIAGE_LABELS = TRIAGE_LABEL_FORMULATIONS[TRIAGE_LABEL_FORMULATION_ID];
const TRIAGE_CONFIDENCE_THRESHOLDS = {
    aiNeeded: 0.75,
    locallySufficient: 0.80,
};
class ProviderError extends Error {
    code;
    status;
    constructor(code, message, status) {
        super(message);
        this.code = code;
        this.status = status;
        this.name = "ProviderError";
    }
}
class ClassifierError extends Error {
    code;
    status;
    constructor(code, message, status) {
        super(message);
        this.code = code;
        this.status = status;
        this.name = "ClassifierError";
    }
}
const CATEGORY_ALIASES = {
    style: "clarity",
    wordiness: "conciseness",
    capitalization: "capitalization",
    "sentence structure": "sentence structure",
    "passive voice": "passive voice",
    grammar: "grammar",
    spelling: "spelling",
    punctuation: "punctuation",
    clarity: "clarity",
    conciseness: "conciseness",
    "word choice": "word choice",
    repetition: "repetition",
    tone: "tone",
    formality: "formality",
    readability: "readability",
    fluency: "fluency",
    consistency: "consistency",
};
// Explicit allowlist of the IssueCategory values we accept from a provider.
// CATEGORY_ALIASES is a plain object, so a bare lookup would fall through to
// Object.prototype for keys such as "__proto__", "constructor" or "toString"
// and return a non-string value that later breaks React rendering.
const VALID_CATEGORIES = new Set([
    "spelling",
    "grammar",
    "punctuation",
    "clarity",
    "conciseness",
    "word choice",
    "repetition",
    "tone",
    "formality",
    "readability",
    "fluency",
    "passive voice",
    "sentence structure",
    "consistency",
    "capitalization",
]);
const VALID_SEVERITIES = new Set(["low", "medium", "high"]);
const MAX_PROVIDER_RESPONSE_CHARS = 2_000_000;
const MAX_PROVIDER_ISSUES_PER_RESPONSE = 250;
const MAX_PROVIDER_ERROR_RESPONSE_BYTES = 16_384;
function providerAnalysisNow() {
    return typeof performance !== "undefined" && typeof performance.now === "function" ? performance.now() : Date.now();
}
function isRecord(value) {
    return Boolean(value && typeof value === "object" && !Array.isArray(value));
}
function parseProviderPayload(value) {
    const parsed = parseJsonContent(value);
    if (!isRecord(parsed) || !Array.isArray(parsed.issues))
        return null;
    const rawIssues = parsed.issues.slice(0, MAX_PROVIDER_ISSUES_PER_RESPONSE);
    const issues = rawIssues.flatMap((raw) => {
        if (!isRecord(raw) || typeof raw.start !== "number" || !Number.isFinite(raw.start) || typeof raw.end !== "number" || !Number.isFinite(raw.end) || typeof raw.original !== "string" || typeof raw.category !== "string" || typeof raw.severity !== "string")
            return [];
        return [{
                start: raw.start,
                end: raw.end,
                original: raw.original,
                replacement: typeof raw.replacement === "string" ? raw.replacement : "",
                category: raw.category,
                severity: raw.severity,
                confidence: typeof raw.confidence === "number" ? raw.confidence : undefined,
                title: typeof raw.title === "string" ? raw.title : "Writing suggestion",
                explanation: typeof raw.explanation === "string" ? raw.explanation : "Review this change before applying it.",
                ruleId: typeof raw.ruleId === "string" ? raw.ruleId : undefined,
            }];
    });
    const tone = Array.isArray(parsed.tone)
        ? parsed.tone.filter((item) => typeof item === "string").slice(0, 8)
        : [];
    return { issues, tone };
}
function estimateTokens(text) {
    return Math.ceil(text.length / 4);
}
function parseCustomHeaders(value) {
    try {
        const parsed = JSON.parse(value || "{}");
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
            return {};
        return Object.fromEntries(Object.entries(parsed)
            .filter(([key, item]) => typeof item === "string" && key.length < 80 && !/^(authorization|cookie|host|content-length|content-type|origin|set-cookie|transfer-encoding|proxy-authorization|proxy-authenticate|x-api-key)$/iu.test(key))
            .map(([key, item]) => [key, String(item).slice(0, 500)]));
    }
    catch {
        return {};
    }
}
function validateProviderUrl(baseUrl) {
    let parsed;
    try {
        parsed = new URL(baseUrl.trim());
    }
    catch {
        throw new ProviderError("invalid-url", "Enter a valid provider URL, including https://.");
    }
    const localHost = ["localhost", "127.0.0.1", "::1"].includes(parsed.hostname);
    if (parsed.username || parsed.password || parsed.hash) {
        throw new ProviderError("invalid-url", "Provider URLs cannot contain credentials or fragments.");
    }
    if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && localHost)) {
        throw new ProviderError("insecure-url", "Use HTTPS for provider URLs. HTTP is allowed only for localhost development.");
    }
    return parsed;
}
function endpointFor(baseUrl) {
    const parsed = validateProviderUrl(baseUrl);
    const path = parsed.pathname.replace(/\/$/u, "");
    parsed.pathname = path.endsWith("/chat/completions") ? path : `${path}/chat/completions`;
    return parsed.toString();
}
/**
 * Checks a provider configuration without touching any draft text.
 *
 * BYOK setup fails silently today: a typo'd URL or revoked key only
 * surfaces later as a vague analysis error mid-draft. This lists models
 * (GET {base}/models with the key) so settings can say "connected" before
 * the writer depends on it. It sends the key in the Authorization header
 * and nothing else — no draft text, no goals, no usage beyond the check.
 */
async function testProviderConnection(settings, options = {}) {
    if (!settings.apiKey.trim()) {
        return { ok: false, message: "Add an API key first, then test the connection." };
    }
    let modelsUrl;
    try {
        const parsed = validateProviderUrl(settings.baseUrl);
        const path = parsed.pathname.replace(/\/$/u, "");
        parsed.pathname = path.endsWith("/models") ? path : `${path}/models`;
        modelsUrl = parsed.toString();
    }
    catch (error) {
        if (error instanceof ProviderError)
            return { ok: false, message: error.message };
        throw error;
    }
    const timeoutController = new AbortController();
    const timeout = setTimeout(() => timeoutController.abort(), Math.max(1_000, options.timeoutMs ?? 15_000));
    const cancel = () => timeoutController.abort();
    options.signal?.addEventListener("abort", cancel, { once: true });
    const startedAt = Date.now();
    try {
        const response = await fetch(modelsUrl, {
            method: "GET",
            signal: timeoutController.signal,
            headers: {
                Accept: "application/json",
                Authorization: "Bearer " + settings.apiKey.trim(),
                ...parseCustomHeaders(settings.customHeaders),
            },
        });
        if (response.status === 401 || response.status === 403) {
            return { ok: false, message: "The endpoint rejected the API key. Check the key and try again." };
        }
        if (response.status === 404) {
            return { ok: false, message: "Connected, but there is no /models endpoint here. Check the base URL." };
        }
        if (!response.ok) {
            return { ok: false, message: `The endpoint answered ${response.status}. Check the base URL and try again.` };
        }
        let modelCount = 0;
        try {
            const payload = await response.json();
            if (isRecord(payload) && Array.isArray(payload.data))
                modelCount = payload.data.length;
        }
        catch {
            // A 2xx without a models body still proves URL + key work.
        }
        return {
            ok: true,
            message: modelCount > 0
                ? `Connected — ${modelCount} ${modelCount === 1 ? "model" : "models"} listed.`
                : "Connected — the endpoint accepted the API key.",
            latencyMs: Date.now() - startedAt,
        };
    }
    catch (error) {
        if (options.signal?.aborted || isAbortError(error)) {
            return { ok: false, message: timeoutController.signal.aborted && !options.signal?.aborted ? "The endpoint did not answer in time. Check the URL and try again." : "The connection test was cancelled." };
        }
        if (error instanceof TypeError) {
            return { ok: false, message: "Could not reach the endpoint. Check the URL, the network, and that it allows browser requests." };
        }
        throw error;
    }
    finally {
        clearTimeout(timeout);
        options.signal?.removeEventListener("abort", cancel);
    }
}
function parseJsonContent(value) {
    if (typeof value !== "string")
        return value;
    const cleaned = value.trim().replace(/^```(?:json)?\s*/iu, "").replace(/\s*```$/u, "");
    try {
        return JSON.parse(cleaned);
    }
    catch {
        const start = cleaned.indexOf("{");
        const end = cleaned.lastIndexOf("}");
        if (start >= 0 && end > start) {
            try {
                return JSON.parse(cleaned.slice(start, end + 1));
            }
            catch {
                return null;
            }
        }
        return null;
    }
}
function contentFromPayload(payload) {
    if (!isRecord(payload) || !Array.isArray(payload.choices) || payload.choices.length === 0)
        return null;
    const first = payload.choices[0];
    if (!isRecord(first) || !isRecord(first.message))
        return null;
    const content = first.message.content;
    if (Array.isArray(content)) {
        return content.flatMap((part) => {
            if (typeof part === "string")
                return [part];
            if (isRecord(part) && typeof part.text === "string")
                return [part.text];
            return [];
        }).join("");
    }
    return typeof content === "string" ? content : null;
}
function validateProviderContent(content, kind) {
    if (!content?.trim())
        throw new ProviderError("invalid-json", "The provider returned no usable model content.");
    const parsed = parseJsonContent(content);
    if (!isRecord(parsed))
        throw new ProviderError("invalid-json", "The provider returned model content that was not valid JSON.");
    if (kind === "analysis" && (!Array.isArray(parsed.issues) || !Array.isArray(parsed.tone))) {
        throw new ProviderError("invalid-json", "The provider returned an invalid Draftwise analysis.");
    }
    if (kind === "rewrite" && (typeof parsed.replacement !== "string" || !parsed.replacement.trim())) {
        throw new ProviderError("invalid-json", "The provider returned an invalid Draftwise rewrite.");
    }
    return content;
}
async function readResponseTextLimited(response, maxBytes) {
    const declaredLength = Number(response.headers.get("content-length") || 0);
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
        await response.body?.cancel().catch(() => undefined);
        return { text: "", truncated: true };
    }
    if (!response.body || typeof response.body.getReader !== "function") {
        const text = await response.text();
        return { text: text.slice(0, maxBytes), truncated: text.length > maxBytes };
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let bytesRead = 0;
    let text = "";
    try {
        while (true) {
            const { done, value } = await reader.read();
            if (done)
                break;
            bytesRead += value.byteLength;
            if (bytesRead > maxBytes) {
                await reader.cancel().catch(() => undefined);
                return { text, truncated: true };
            }
            text += decoder.decode(value, { stream: true });
        }
        text += decoder.decode();
        return { text, truncated: false };
    }
    finally {
        reader.releaseLock();
    }
}
function providerErrorForStatus(status) {
    if (status === 401 || status === 403)
        return new ProviderError("unauthorized", "The provider rejected this API key.", status);
    if (status === 404)
        return new ProviderError("invalid-model", "The provider could not find this model or endpoint.", status);
    if (status === 429)
        return new ProviderError("rate-limited", "The provider is rate-limiting requests. Try again in a moment.", status);
    return new ProviderError("unknown", `The provider returned an error (${status}).`, status);
}
function isRetryableStatus(status, service) {
    return service === "classifier"
        ? [429, 502, 503, 504].includes(status)
        : [429, 500, 502, 503, 504].includes(status);
}
function isAbortError(error) {
    return error instanceof DOMException && error.name === "AbortError";
}
function abortError() {
    return typeof DOMException === "undefined"
        ? Object.assign(new Error("The request was aborted."), { name: "AbortError" })
        : new DOMException("The request was aborted.", "AbortError");
}
function retryAfterMs(response, attempt) {
    const value = response.headers.get("retry-after")?.trim();
    if (value) {
        const seconds = Number(value);
        if (Number.isFinite(seconds))
            return Math.max(0, Math.min(5_000, seconds * 1_000));
        const timestamp = Date.parse(value);
        if (Number.isFinite(timestamp))
            return Math.max(0, Math.min(5_000, timestamp - Date.now()));
    }
    return Math.min(1_500, 100 * (2 ** attempt));
}
function waitForRetry(delayMs, signal) {
    if (signal?.aborted)
        return Promise.reject(abortError());
    return new Promise((resolve, reject) => {
        const cancel = () => {
            clearTimeout(timer);
            signal?.removeEventListener("abort", cancel);
            reject(abortError());
        };
        const timer = setTimeout(() => {
            signal?.removeEventListener("abort", cancel);
            resolve();
        }, delayMs);
        signal?.addEventListener("abort", cancel, { once: true });
    });
}
async function fetchWithRetry(request, options) {
    const maxRetries = Math.max(0, Math.min(3, Math.floor(options.maxRetries ?? 2)));
    let attempt = 0;
    while (true) {
        if (options.signal?.aborted)
            throw abortError();
        try {
            options.onRequest?.();
            const response = await request();
            if (!isRetryableStatus(response.status, options.service) || attempt >= maxRetries)
                return response;
            const delayMs = retryAfterMs(response, attempt);
            options.onRetry?.({ service: options.service, attempt: attempt + 1, delayMs });
            await waitForRetry(delayMs, options.signal);
            attempt += 1;
        }
        catch (error) {
            if (options.signal?.aborted || isAbortError(error) || attempt >= maxRetries || !(error instanceof TypeError))
                throw error;
            const delayMs = Math.min(1_500, 100 * (2 ** attempt));
            options.onRetry?.({ service: options.service, attempt: attempt + 1, delayMs });
            await waitForRetry(delayMs, options.signal);
            attempt += 1;
        }
    }
}
async function requestProvider(settings, messages, signal, timeoutMs = 25_000, options = {}) {
    if (!settings.apiKey.trim())
        throw new ProviderError("missing-key", "Add an API key in Settings to enable AI suggestions.");
    const model = settings.model.trim();
    if (!model || model.length > 200 || /[\u0000-\u001f]/u.test(model))
        throw new ProviderError("invalid-model", "Add a valid model ID in Settings before enabling AI.");
    const endpoint = endpointFor(settings.baseUrl);
    const timeoutController = new AbortController();
    const timeout = setTimeout(() => timeoutController.abort(), Math.max(1_000, timeoutMs));
    const cancel = () => timeoutController.abort();
    signal?.addEventListener("abort", cancel, { once: true });
    const call = async (includeResponseFormat) => {
        const response = await fetchWithRetry(() => fetch(endpoint, {
            method: "POST",
            signal: timeoutController.signal,
            headers: {
                "Content-Type": "application/json",
                Authorization: "Bearer " + settings.apiKey.trim(),
                ...parseCustomHeaders(settings.customHeaders),
            },
            body: JSON.stringify({
                model,
                temperature: Math.max(0, Math.min(1, settings.temperature)),
                max_tokens: Math.max(100, Math.min(4000, settings.maxTokens)),
                ...(includeResponseFormat ? { response_format: { type: "json_object" } } : {}),
                messages,
            }),
        }), { service: "provider", signal: timeoutController.signal, onRequest: options.onRequest, onRetry: options.onRetry });
        if (!response.ok) {
            const errorBody = await readResponseTextLimited(response, MAX_PROVIDER_ERROR_RESPONSE_BYTES).catch(() => ({ text: "", truncated: true }));
            if (includeResponseFormat && response.status === 400 && /response_format|json_object|unsupported/iu.test(errorBody.text))
                return call(false);
            throw providerErrorForStatus(response.status);
        }
        let responseText;
        try {
            const body = await readResponseTextLimited(response, MAX_PROVIDER_RESPONSE_CHARS);
            if (body.truncated)
                throw new ProviderError("invalid-json", "The provider response was too large to process safely.");
            responseText = body.text;
        }
        catch (error) {
            if (error instanceof ProviderError)
                throw error;
            throw new ProviderError("invalid-json", "The provider returned a response that was not valid JSON.");
        }
        let payload;
        try {
            payload = JSON.parse(responseText);
        }
        catch {
            throw new ProviderError("invalid-json", "The provider returned a response that was not valid JSON.");
        }
        return validateProviderContent(contentFromPayload(payload), options.responseKind ?? "analysis");
    };
    try {
        return await call(true);
    }
    catch (error) {
        if (error instanceof ProviderError)
            throw error;
        if (signal?.aborted)
            throw error;
        if (error instanceof DOMException && error.name === "AbortError")
            throw new ProviderError("timeout", "The provider took too long to respond.");
        if (error instanceof TypeError)
            throw new ProviderError("cors", "The provider could not be reached. This may be a CORS or network permission issue.");
        throw new ProviderError("unknown", "The provider request failed. Local analysis is still available.");
    }
    finally {
        clearTimeout(timeout);
        signal?.removeEventListener("abort", cancel);
    }
}
/**
 * Everything the model must respect about this writer's setup.
 *
 * The previous version sent only audience, intent, tone, dialect and a
 * contractions flag. Everything else the writer had configured was invisible to
 * the model, which is how an AI suggestion could propose "correcting" a term the
 * writer had explicitly required, or normalising a name in their personal
 * dictionary. Local rules already honoured all of this; the provider now does
 * too, so both halves of Draftwise agree about what is intentional.
 *
 * Bounded on purpose: a writer with a long dictionary should not pay for it in
 * every request, and a prompt full of noise is a prompt full of ignored rules.
 */
function buildGoalsContext(goals, preferences) {
    const lines = [
        `Audience: ${goals.audience}.`,
        `Intent: ${goals.intent}.`,
        `Desired tone: ${goals.tone}.`,
        `Dialect: ${preferences?.dialect ?? "en-GB"}.`,
        `Contractions: ${preferences?.allowContractions === false ? "avoid" : "allowed"}.`,
    ];
    if (preferences) {
        if (preferences.preferredSentenceLength) {
            lines.push(`Preferred sentence length: ${preferences.preferredSentenceLength}.`);
        }
        if (preferences.oxfordComma === false)
            lines.push("Oxford comma: omit.");
    }
    if (goals.documentType)
        lines.push(`Document type: ${goals.documentType}.`);
    if (typeof goals.targetLength === "number" && goals.targetLength > 0) {
        lines.push(`Target length: about ${goals.targetLength} words.`);
    }
    // Required terminology is a hard constraint, not a hint: the local rules flag
    // its absence, so the provider must never suggest removing or rewording it.
    const required = (goals.requiredTerminology ?? []).map((term) => term.trim()).filter(Boolean);
    if (required.length)
        lines.push(`Must use and must not be altered: ${required.map((term) => `"${term}"`).join(", ")}.`);
    const forbidden = (goals.forbiddenTerminology ?? []).map((term) => term.trim()).filter(Boolean);
    if (forbidden.length)
        lines.push(`Never use: ${forbidden.map((term) => `"${term}"`).join(", ")}.`);
    // Per-document swaps are stated first and win over the global map: the
    // local rules enforce the document's value for an overlapping "from", so
    // the provider must agree rather than reintroduce the global one.
    const documentSwaps = Object.entries(goals.preferredReplacements ?? {}).filter(([from, to]) => from && to);
    const documentFroms = new Set(documentSwaps.map(([from]) => from.toLocaleLowerCase()));
    if (documentSwaps.length) {
        lines.push(`This document uses these exact terms (they overrule the general style guide): ${documentSwaps.slice(0, 12).map(([from, to]) => `"${from}" -> "${to}"`).join(", ")}.`);
    }
    if (preferences) {
        const preferred = Object.entries(preferences.preferredTerminology ?? {})
            .filter(([from, to]) => from && to && !documentFroms.has(from.toLocaleLowerCase()))
            .slice(0, 12);
        if (preferred.length) {
            lines.push(`Use these exact terms: ${preferred.map(([from, to]) => `"${from}" -> "${to}"`).join(", ")}.`);
        }
        const dictionary = (preferences.personalDictionary ?? []).map((word) => word.trim()).filter(Boolean).slice(0, 30);
        if (dictionary.length)
            lines.push(`Correct as written, never flag: ${dictionary.join(", ")}.`);
        const names = (preferences.names ?? []).map((name) => name.trim()).filter(Boolean).slice(0, 20);
        if (names.length)
            lines.push(`Proper names, leave alone: ${names.join(", ")}.`);
        const blocked = (preferences.blockedWords ?? []).map((word) => word.trim()).filter(Boolean).slice(0, 20);
        if (blocked.length)
            lines.push(`Words the writer rejects: ${blocked.join(", ")}.`);
    }
    return lines.join(" ");
}
/**
 * A compact outline of the whole document, so a chunk is read in the context of
 * the argument it belongs to rather than as an isolated passage.
 *
 * This is what makes long-document feedback improve instead of fragmenting: the
 * model can tell which section it is looking at and what the draft is trying to
 * do overall. Bounded to a short list of openings so it never dominates the
 * request.
 */
function buildDocumentContext(outline) {
    if (!outline || outline.sections.length === 0)
        return "";
    const parts = [];
    if (outline.focus)
        parts.push(`Draft focus: ${outline.focus}`);
    if (outline.themes.length) {
        parts.push(`Recurring subjects: ${outline.themes.slice(0, 6).map((theme) => theme.term).join(", ")}.`);
    }
    parts.push(`Structure (${outline.sections.length} section${outline.sections.length === 1 ? "" : "s"}): `
        + outline.sections.slice(0, 12).map((section) => {
            const label = section.topic ? `${section.topic}` : firstSentenceLabel(section.opening);
            return `${section.index + 1}. ${label}`;
        }).join(" | "));
    return parts.join(" ");
}
function firstSentenceLabel(opening) {
    const words = opening.trim().split(/\s+/u).slice(0, 7).join(" ");
    return words.length > 60 ? `${words.slice(0, 59)}…` : words;
}
function analysisPrompt(chunk, goals, preferences, outline, foundRules = []) {
    // The chunk text carries a context window on both sides of the span it owns.
    // Saying which part is which stops the model reporting issues in text that a
    // neighbouring chunk already owns, which is wasted spend and duplicate advice.
    const contextLength = chunk.startOffset > chunk.contentStartOffset
        ? chunk.contentStartOffset - chunk.startOffset
        : 0;
    const trailingLength = chunk.endOffset > chunk.contentEndOffset ? chunk.endOffset - chunk.contentEndOffset : 0;
    const spanNote = contextLength || trailingLength
        ? `The passage below includes surrounding context for reference. Only the passage between the CONTEXT markers is yours to report on; report ranges as offsets into the whole block below, and do not raise issues in the context.`
        : `Report ranges as offsets into the text below.`;
    const previous = foundRules.length
        ? `\nOther checks have already covered: ${foundRules.slice(0, 12).join(", ")}. Do not repeat those findings unless you are correcting something they got wrong.`
        : "";
    const document = buildDocumentContext(outline);
    return `You are Draftwise, a careful writing editor. Return JSON only. ${buildGoalsContext(goals, preferences)}
Preserve meaning, facts, names, numbers, URLs, and quoted text. Suggest only high-confidence, useful changes. Never silently rewrite the whole passage.
${document}${document ? "\n" : ""}This is chunk ${chunk.id} of a larger document. Return ranges relative to the text below, not the full document. Every original must exactly match its range. Use one of these stable categories: spelling, grammar, punctuation, clarity, conciseness, word choice, repetition, tone, formality, readability, fluency, passive voice, sentence structure, consistency, capitalization. Include confidence from 0 to 1 and a ruleId.${previous}
${spanNote} Begin and end your CONTEXT markers on their own lines.
JSON shape: {"issues":[{"start":0,"end":4,"original":"text","replacement":"Text","category":"grammar","severity":"medium","confidence":0.9,"ruleId":"grammar-example","title":"Short title","explanation":"Plain explanation."}],"tone":["direct"]}

--- CONTEXT START (do not report on this) ---
${chunk.text.slice(0, contextLength)}
--- CONTEXT END ---
${chunk.text.slice(contextLength, chunk.text.length - trailingLength)}
--- CONTEXT START (do not report on this) ---
${chunk.text.slice(chunk.text.length - trailingLength)}
--- CONTEXT END ---`;
}
function normaliseCategory(value) {
    if (typeof value !== "string")
        return null;
    const key = value.toLocaleLowerCase().trim();
    if (!Object.prototype.hasOwnProperty.call(CATEGORY_ALIASES, key))
        return null;
    const category = CATEGORY_ALIASES[key];
    return VALID_CATEGORIES.has(category) ? category : null;
}
function aiIssueFingerprint(ruleId, original, replacement) {
    const value = `${ruleId}\u001f${original}\u001f${replacement}`;
    let hash = 2_166_136_261;
    for (let index = 0; index < value.length; index += 1) {
        hash ^= value.charCodeAt(index);
        hash = Math.imul(hash, 16_777_619);
    }
    return (hash >>> 0).toString(36);
}
function parseAnalysisIssues(value, sourceText, chunkId) {
    const parsed = parseProviderPayload(value);
    if (!parsed)
        return [];
    return parsed.issues.flatMap((candidate) => {
        const start = Math.max(0, Math.floor(candidate.start));
        const end = Math.min(sourceText.length, Math.floor(candidate.end));
        const category = normaliseCategory(candidate.category);
        const severity = candidate.severity.toLocaleLowerCase();
        if (!category || !VALID_SEVERITIES.has(severity) || end <= start)
            return [];
        const original = sourceText.slice(start, end);
        if (!original || original !== candidate.original)
            return [];
        const confidence = Math.max(0, Math.min(1, candidate.confidence ?? 0.72));
        const ruleId = candidate.ruleId?.slice(0, 80) || "ai-suggestion";
        const replacement = candidate.replacement.slice(0, 1000);
        return [{
                id: `ai-${chunkId ?? "full"}-${start}-${end}-${aiIssueFingerprint(ruleId, original, replacement)}`,
                ruleId,
                chunkId,
                start,
                end,
                original,
                replacement,
                category,
                severity,
                confidence,
                title: candidate.title.slice(0, 120),
                explanation: candidate.explanation.slice(0, 500),
                source: "ai",
            }];
    });
}
function parseAnalysisResponse(value, sourceText, options = {}) {
    const startedAt = providerAnalysisNow();
    const parsed = parseProviderPayload(value);
    if (!parsed)
        return null;
    const local = analyzeLocally(sourceText, options.preferences, options.goals);
    const aiIssues = parseAnalysisIssues(value, sourceText);
    const issues = mergeAnalysisIssues([...local.issues, ...aiIssues]);
    const stats = getWritingStats(sourceText);
    const scores = scoreWriting(stats, issues, options.goals, sourceText);
    const diagnostics = createAnalysisDiagnostics(issues.length, startedAt, "provider");
    return {
        analysedText: sourceText,
        issues,
        tone: parsed.tone.length ? parsed.tone.slice(0, 4) : inferTone(sourceText),
        scores,
        stats,
        source: "local+ai",
        ...(diagnostics ? { diagnostics } : {}),
    };
}
async function mapWithConcurrency(items, worker, options = {}) {
    if (!items.length)
        return [];
    const results = new Array(items.length);
    const concurrency = Math.max(1, Math.min(items.length, Math.floor(options.concurrency ?? PROVIDER_CONCURRENCY)));
    let nextIndex = 0;
    const runWorker = async () => {
        while (true) {
            const index = nextIndex;
            nextIndex += 1;
            if (index >= items.length)
                return;
            if (options.signal?.aborted)
                throw abortError();
            try {
                results[index] = { status: "fulfilled", value: await worker(items[index], index) };
            }
            catch (reason) {
                results[index] = { status: "rejected", reason };
            }
        }
    };
    const workerResults = await Promise.allSettled(Array.from({ length: concurrency }, () => runWorker()));
    if (options.signal?.aborted)
        throw abortError();
    const workerFailure = workerResults.find((result) => result.status === "rejected");
    if (workerFailure)
        throw workerFailure.reason;
    return results;
}
/**
 * When every chunk fails, a soft "invalid-json" failure is not a reason to
 * alarm the writer — local analysis stays available. A hard failure among the
 * other chunks (auth, rate limit, timeout, CORS, bad model) is: checking only
 * the first rejection used to hide it behind a harmless-looking JSON error.
 */
function rethrowHardProviderFailure(results) {
    const failures = results
        .filter((result) => result.status === "rejected")
        .map((result) => result.reason);
    const hard = failures.filter((reason) => !(reason instanceof ProviderError && reason.code === "invalid-json"));
    if (!hard.length)
        return;
    const priority = ["unauthorized", "rate-limited", "invalid-model", "timeout", "cors"];
    const rank = (reason) => {
        if (!(reason instanceof ProviderError))
            return 0;
        const index = priority.indexOf(reason.code);
        return index === -1 ? 1 : index;
    };
    hard.sort((left, right) => rank(left) - rank(right));
    throw hard[0];
}
function createProviderRequestMetrics() {
    return { requests: 0, httpRequests: 0, estimatedInputTokens: 0, estimatedOutputTokens: 0, retries: 0, retryDelayMs: 0 };
}
function recordProviderRequest(metrics, settings, messages) {
    metrics.requests += 1;
    metrics.estimatedInputTokens += estimateTokens(messages.map((message) => message.content).join("\n"));
    metrics.estimatedOutputTokens += Math.max(100, Math.min(4_000, settings.maxTokens));
}
function providerRequestObservers(metrics) {
    return {
        onRequest: () => { metrics.httpRequests += 1; },
        onRetry: (observation) => {
            metrics.retries += 1;
            metrics.retryDelayMs += observation.delayMs;
        },
    };
}
function providerDiagnostics(metrics) {
    return {
        providerRequests: metrics.requests,
        providerHttpRequests: metrics.httpRequests,
        estimatedProviderInputTokens: metrics.estimatedInputTokens,
        estimatedProviderOutputTokens: metrics.estimatedOutputTokens,
        providerRetries: metrics.retries,
        providerRetryDelayMs: metrics.retryDelayMs,
    };
}
function triageDiagnostics(metrics, providerMetrics) {
    return {
        ...providerDiagnostics(providerMetrics),
        classifierRetries: metrics.classifierRetries,
        classifierRetryDelayMs: metrics.classifierRetryDelayMs,
    };
}
function selectProviderWorkload(chunks, options) {
    const maxChunks = Math.max(0, Math.floor(options.maxAiChunks ?? MAX_AI_CHUNKS_PER_ANALYSIS));
    const maxChars = Math.max(0, Math.floor(options.maxAiChars ?? MAX_AI_CHARS_PER_ANALYSIS));
    const decisions = new Map((options.triageDecisions ?? []).map((decision) => [decision.chunkId, decision]));
    const ranked = chunks
        .map((chunk, index) => ({
        chunk,
        index,
        changed: Boolean(options.changedRange && chunk.contentStartOffset < options.changedRange.end && chunk.contentEndOffset > options.changedRange.start),
        semanticPriority: decisions.get(chunk.id)?.decision === "ai-needed" ? 2 : decisions.get(chunk.id)?.decision === "uncertain" ? 1 : 0,
        confidence: decisions.get(chunk.id)?.confidence ?? 0,
    }))
        .sort((left, right) => Number(right.changed) - Number(left.changed)
        || right.semanticPriority - left.semanticPriority
        || right.confidence - left.confidence
        || left.index - right.index);
    const selected = [];
    let characters = 0;
    for (const item of ranked) {
        if (selected.length >= maxChunks || characters + item.chunk.text.length > maxChars)
            continue;
        selected.push(item.chunk);
        characters += item.chunk.text.length;
    }
    selected.sort((left, right) => chunks.indexOf(left) - chunks.indexOf(right));
    return {
        selected,
        skipped: Math.max(0, chunks.length - selected.length),
    };
}
async function analyzeWithProvider(text, goals, settings, options = {}) {
    const startedAt = providerAnalysisNow();
    const preferences = options.preferences;
    const local = options.localAnalysis ?? analyzeLocally(text, preferences, goals);
    // Whole-document context, so the model reads a chunk as part of an argument
    // rather than an isolated passage. Built locally: no extra network call, and
    // it is the same outline the writer already sees in the app.
    const outline = options.outline ?? buildDocumentOutline(text, local.stats);
    const alreadyFound = [...new Set(local.issues.map((issue) => issue.ruleId))];
    const changed = options.changedRange && text.length > options.changedRange.start
        ? expandRangeToContext(text, options.changedRange, options.contextWindow ?? 320)
        : null;
    const chunks = createAnalysisChunks(text, {
        maxChars: options.maxChunkChars ?? 8_000,
        contextWindow: options.contextWindow ?? 320,
        startOffset: changed?.start,
        endOffset: changed?.end,
    });
    if (!chunks.length)
        return { ...local, analysedText: text, source: "local" };
    const workload = selectProviderWorkload(chunks, options);
    const providerMetrics = createProviderRequestMetrics();
    if (!workload.selected.length) {
        const diagnostics = createAnalysisDiagnostics(local.issues.length, startedAt, "provider", providerDiagnostics(providerMetrics));
        return {
            ...local,
            analysedText: text,
            source: "local",
            changedRange: options.changedRange ?? undefined,
            aiCoverage: { requestedChunks: chunks.length, attemptedChunks: 0, successfulChunks: 0, failedChunks: 0, skippedChunks: workload.skipped },
            ...(diagnostics ? { diagnostics } : {}),
        };
    }
    const settled = await mapWithConcurrency(workload.selected, async (chunk) => {
        const messages = [
            { role: "system", content: "You are a privacy-first writing assistant. Do not return HTML, markdown, or secrets." },
            { role: "user", content: analysisPrompt(chunk, goals, preferences, outline, alreadyFound) },
        ];
        recordProviderRequest(providerMetrics, settings, messages);
        return {
            chunk,
            response: await requestProvider(settings, messages, options.signal, options.timeoutMs, providerRequestObservers(providerMetrics)),
        };
    }, { concurrency: options.providerConcurrency, signal: options.signal });
    const successful = settled.flatMap((result) => result.status === "fulfilled" ? [result.value] : []);
    const failed = settled.filter((result) => result.status === "rejected").length;
    if (!successful.length)
        rethrowHardProviderFailure(settled);
    const aiIssues = successful.flatMap(({ chunk, response }) => {
        return parseAnalysisIssues(response, chunk.text, chunk.id)
            .map((issue) => mapChunkIssue(issue, chunk, text))
            .filter((issue) => Boolean(issue));
    });
    const issues = mergeAnalysisIssues([...local.issues, ...aiIssues]);
    const stats = getWritingStats(text);
    const diagnostics = createAnalysisDiagnostics(issues.length, startedAt, "provider");
    return {
        ...local,
        analysedText: text,
        issues,
        scores: scoreWriting(stats, issues, goals, text),
        stats,
        source: successful.length ? "local+ai" : "local",
        changedRange: options.changedRange ?? undefined,
        aiCoverage: {
            requestedChunks: chunks.length,
            attemptedChunks: workload.selected.length,
            successfulChunks: successful.length,
            failedChunks: failed,
            skippedChunks: workload.skipped,
        },
        ...(diagnostics ? { diagnostics: { ...diagnostics, ...providerDiagnostics(providerMetrics) } } : {}),
    };
}
function localRewrite(text, instruction) {
    const lower = instruction.toLocaleLowerCase();
    let result = text;
    if (lower.includes("shorten") || lower.includes("concise")) {
        result = result
            .replace(/\bin order to\b/giu, "to")
            .replace(/\bat this point in time\b/giu, "now")
            .replace(/\bdue to the fact that\b/giu, "because")
            .replace(/\bin the event that\b/giu, "if");
    }
    if (lower.includes("formal") || lower.includes("professional") || lower.includes("academic")) {
        result = expandContractions(result);
    }
    if (lower.includes("casual") || lower.includes("friendly") || lower.includes("friendlier") || lower.includes("warmer") || lower.includes("conversational")) {
        result = contractFormal(result);
    }
    if (lower.includes("simplify") || lower.includes("simply")) {
        result = result
            .replace(/\butilize\b/giu, "use")
            .replace(/\bcommence\b/giu, "start")
            .replace(/\bpurchase\b/giu, "buy")
            .replace(/\bassist\b/giu, "help");
    }
    return result || text;
}
const PROTECTED_TOKEN_PATTERNS = [
    { kind: "url", pattern: /https?:\/\/[^\s)]+/giu },
    { kind: "email", pattern: /\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b/giu },
    { kind: "date", pattern: /\b(?:\d{4}-\d{1,2}-\d{1,2}|\d{1,4}[/-]\d{1,2}[/-]\d{1,4}|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{1,2}(?:,\s*|\s+)\d{2,4}|\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{2,4})\b/giu },
    { kind: "currency", pattern: /(?:[$€£¥]\s?\d[\d,.]*|\b\d[\d,.]*\s?(?:usd|eur|gbp|jpy)\b)/giu },
    { kind: "percentage", pattern: /\b\d[\d,.]*%/gu },
    // An identifier needs an explicit label separator and a value that looks like
    // a reference rather than a word: "id: 4021", "ref A-99", "ticket#88213",
    // "case 117". Requiring a digit (or an alphanumeric run with no spaces) is
    // what separates an identifier from ordinary English — without it the
    // pattern matched "identity", "ideology", "case study" and "refine", and any
    // rewrite that legitimately touched one of those was rejected as damaging a
    // protected token.
    { kind: "identifier", pattern: /\b(?:id|ticket|case|ref(?:erence)?)(?:#[a-z0-9][a-z0-9_-]{2,}|[:\s]\s*(?:[a-z]-)?[a-z0-9][a-z0-9_-]*\d[a-z0-9_-]*)\b|\b[A-Z][A-Z0-9]{1,}(?:-[A-Z0-9]+)+\b/giu },
    { kind: "uuid", pattern: /\b[0-9a-f]{8}-[0-9a-f-]{27,}\b/giu },
    { kind: "filename", pattern: /\b[\w.-]+\.(?:pdf|docx?|csv|xlsx?|json|ts|tsx|js|jsx|md|png|jpe?g|gif)\b/giu },
    // Model names need a recognisable product stem, or an explicit "model 3"
    // style label. A bare "v" matched every "v2"-looking token and "model" on its
    // own matched ordinary sentences about a model of anything.
    { kind: "model", pattern: /\b(?:gpt|claude|gemini|llama|mistral|grok|llama-?[\w.]+)[-_. ]?\d[\w.-]*\b|\b(?:model|version)[#:\s]\s*v?\d[\w.-]*\b|\bv\d+(?:\.\d+)+\b/giu },
];
const QUOTED_PASSAGE_PATTERN = /[“"'](?:[^“"']|[“"']{1,2})+[”"']/gu;
const GENERIC_NUMBER_PATTERN = /\b\d[\d,.]*\b/gu;
function rangesOverlap(left, right) {
    return left.start < right.end && left.end > right.start;
}
function protectedKindsAllowedByInstruction(instruction) {
    const value = String(instruction || "");
    const edit = String.raw `\b(?:change|update|replace|adjust|convert|reformat|correct)\b[\s\S]{0,100}`;
    const gap = String.raw `(?:(?![,.;!?]).){0,100}`;
    // Negation must win wherever it appears. Previously only "do not change X"
    // and "without changing X" were recognised, so "change the wording but not
    // the dates" still allowed the provider to rewrite a protected date.
    const denialScopes = [
        String.raw `\b(?:do\s+not|don't|dont|never|does\s+not|doesn't|must\s+not|mustn't|should\s+not|shouldn't)\s+(?:change|update|replace|adjust|convert|reformat|correct|touch|alter|edit)\b`,
        String.raw `\bwithout\s+(?:changing|updating|replacing|adjusting|converting|reformatting|correcting|touching|altering|editing)\b`,
        String.raw `\b(?:but\s+)?not\b(?:(?:the|any|those|these)\s+)?`,
        String.raw `\bexcept(?:\s+for)?\b`,
        String.raw `\bother\s+than\b`,
        String.raw `\bkeep\b`,
        String.raw `\b(?:preserve|retain)\b`,
    ];
    const leaveTail = String.raw `(?:(?![,.;!?]).){0,60}\b(?:untouched|unchanged|alone|as\s+is)\b`;
    const allowed = new Set();
    const denies = (target) => denialScopes.some((scope) => new RegExp(scope + gap + target, "iu").test(value))
        || new RegExp(String.raw `\bleave\b` + gap + target + leaveTail, "iu").test(value);
    const permits = (target) => !denies(target) && new RegExp(edit + target, "iu").test(value);
    if (permits(String.raw `\bdates?\b`))
        allowed.add("date");
    if (permits(String.raw `\b(?:percentage|percent)s?\b`))
        allowed.add("percentage");
    if (permits(String.raw `\bcurrenc(?:y|ies)\b`))
        allowed.add("currency");
    if (permits(String.raw `\b(?:url|link)s?\b`))
        allowed.add("url");
    if (permits(String.raw `\bemail(?:\s+address)?s?\b`))
        allowed.add("email");
    if (permits(String.raw `\b(?:id|identifier|ticket|reference|case)s?\b`)) {
        allowed.add("identifier");
        allowed.add("uuid");
    }
    if (permits(String.raw `\b(?:quote|quotation|quoted\s+passage)s?\b`))
        allowed.add("quote");
    if (permits(String.raw `\b(?:filename|file\s+name)s?\b`))
        allowed.add("filename");
    if (permits(String.raw `\b(?:model|version)s?\b`))
        allowed.add("model");
    if (permits(String.raw `\b(?:number|value)s?\b`))
        allowed.add("number");
    return allowed;
}
function normaliseAllowedTokensInQuote(value, allowedKinds) {
    let result = value;
    for (const { kind, pattern } of PROTECTED_TOKEN_PATTERNS) {
        if (!allowedKinds.has(kind))
            continue;
        pattern.lastIndex = 0;
        result = result.replace(pattern, `[${kind}]`);
    }
    if (allowedKinds.has("number")) {
        GENERIC_NUMBER_PATTERN.lastIndex = 0;
        result = result.replace(GENERIC_NUMBER_PATTERN, "[number]");
    }
    return result;
}
/**
 * The machine-like spans in a piece of text that a rewrite must preserve.
 *
 * Exported so the patterns can be tested directly. Getting this wrong is
 * expensive in both directions: a token pattern that is too loose protects
 * ordinary prose and silently stops the editor helping, and one that is too
 * narrow lets a rewrite quietly corrupt a filename or a version number.
 */
function protectedTokensIn(text) {
    return [...protectedTokenCounts(text).keys()].map((key) => key.slice(key.indexOf("") + 1));
}
function protectedTokenCounts(text, allowedKinds = new Set()) {
    const counts = new Map();
    const claimed = [];
    const add = (kind, token) => {
        if (allowedKinds.has(kind))
            return;
        const key = `${kind}\u001f${token}`;
        counts.set(key, (counts.get(key) ?? 0) + 1);
    };
    for (const { kind, pattern } of PROTECTED_TOKEN_PATTERNS) {
        pattern.lastIndex = 0;
        for (const match of text.matchAll(pattern)) {
            const start = match.index ?? 0;
            const range = { start, end: start + match[0].length };
            if (claimed.some((existing) => rangesOverlap(existing, range)))
                continue;
            claimed.push(range);
            add(kind, match[0]);
        }
    }
    const quotedRanges = [];
    QUOTED_PASSAGE_PATTERN.lastIndex = 0;
    for (const match of text.matchAll(QUOTED_PASSAGE_PATTERN)) {
        const start = match.index ?? 0;
        const range = { start, end: start + match[0].length };
        quotedRanges.push(range);
        if (!allowedKinds.has("quote"))
            add("quote", normaliseAllowedTokensInQuote(match[0], allowedKinds));
    }
    GENERIC_NUMBER_PATTERN.lastIndex = 0;
    for (const match of text.matchAll(GENERIC_NUMBER_PATTERN)) {
        const start = match.index ?? 0;
        const range = { start, end: start + match[0].length };
        if (claimed.some((existing) => rangesOverlap(existing, range)) || quotedRanges.some((existing) => rangesOverlap(existing, range)))
            continue;
        add("number", match[0]);
    }
    return counts;
}
function hasExactProtectedTokenMultiset(original, replacement, allowedKinds) {
    const originalTokens = protectedTokenCounts(original, allowedKinds);
    const replacementTokens = protectedTokenCounts(replacement, allowedKinds);
    if (originalTokens.size !== replacementTokens.size)
        return false;
    for (const [token, count] of originalTokens) {
        if (replacementTokens.get(token) !== count)
            return false;
    }
    return true;
}
function preserveBoundaryWhitespace(original, replacement) {
    const leading = original.match(/^\s*/u)?.[0] ?? "";
    const trailing = original.match(/\s*$/u)?.[0] ?? "";
    return `${leading}${replacement.trim()}${trailing}`;
}
function validateRewrite(original, replacement, options = {}) {
    if (!replacement.trim())
        throw new ProviderError("invalid-json", "The provider returned an empty rewrite. Nothing was changed.");
    if (/<[^>]+>/u.test(replacement))
        throw new ProviderError("invalid-json", "The provider returned markup. Nothing was changed.");
    if (!options.allowAllProtectedChanges && !hasExactProtectedTokenMultiset(original, replacement, options.allowedKinds ?? new Set())) {
        throw new ProviderError("invalid-json", "The rewrite changed, removed, duplicated, or introduced a protected URL, value, identifier, or quoted passage outside the requested change. Nothing was changed.");
    }
    return preserveBoundaryWhitespace(original, replacement);
}
/**
 * The rewrite prompt, with the selection delimited from its surroundings.
 *
 * Sending only the selection is what makes AI rewrites feel alien: the model
 * cannot see a referent for "it", does not know a term is the writer's own, and
 * defaults to a register the writer never used. Showing the surrounding text
 * fixes all three without widening the edit — the response is still validated
 * and applied against the selection alone, and the writer still chooses whether
 * to accept it.
 */
function buildRewritePrompt(request) {
    const before = (request.contextBefore ?? "").trim();
    const after = (request.contextAfter ?? "").trim();
    if (!before && !after) {
        return `Instruction: ${request.instruction}\n\nText to rewrite:\n${request.text}`;
    }
    return [
        `Instruction: ${request.instruction}`,
        "",
        "Rewrite ONLY the passage between the markers. The text outside the markers is context: keep it out of your answer, and match its voice, tense, and terminology.",
        before ? `BEFORE:\n${before}\n<<<REWRITE>>>${before.endsWith("\n") ? "\n" : " "}` : "<<<REWRITE>>>",
        request.text,
        "<<<END>>>",
        after ? ` ${after}\nAFTER:\n${after}` : "",
    ].filter((line) => line !== "").join("\n");
}
async function rewriteWithProvider(request, settings, signal) {
    if (!settings.apiKey.trim())
        return { replacement: localRewrite(request.text, request.instruction), alternatives: [], explanation: "Local rewrite: AI is off, so your text stayed on this device.", source: "local" };
    const response = await requestProvider(settings, [
        { role: "system", content: `You are a careful writing partner. Return JSON only with {"replacement":"...","alternatives":["..."],"explanation":"..."}. Include up to two genuinely different alternatives when useful. ${buildGoalsContext(request.goals, request.preferences)} Preserve meaning, facts, names, numbers, URLs, dates, identifiers, filenames, and quoted text. Do not add HTML or markdown.` },
        { role: "user", content: buildRewritePrompt(request) },
    ], signal, 25_000, { responseKind: "rewrite" });
    const parsed = parseJsonContent(response);
    if (!isRecord(parsed) || typeof parsed.replacement !== "string" || !parsed.replacement.trim())
        throw new ProviderError("invalid-json", "The provider returned an invalid rewrite. Nothing was changed.");
    const explanation = typeof parsed.explanation === "string" ? parsed.explanation : "";
    const rewriteProtection = {
        allowAllProtectedChanges: request.allowProtectedChanges === true,
        allowedKinds: request.allowProtectedChanges === true ? new Set() : protectedKindsAllowedByInstruction(request.instruction),
    };
    const replacement = validateRewrite(request.text, parsed.replacement, rewriteProtection);
    const alternatives = Array.isArray(parsed.alternatives)
        ? parsed.alternatives
            .filter((alternative) => typeof alternative === "string" && Boolean(alternative.trim()) && alternative.trim() !== replacement)
            .slice(0, 2)
            .flatMap((alternative) => {
            try {
                return [validateRewrite(request.text, alternative, rewriteProtection)];
            }
            catch {
                return [];
            }
        })
        : [];
    return { replacement, alternatives, explanation: explanation.slice(0, 500), source: "ai" };
}
// ---------------------------------------------------------------------------
// classifier.dev triage: cheap gate before expensive provider calls.
// Local rules always run first. Only unresolved/ambiguous chunks are sent to
// classifier.dev, and only `ai-needed` chunks proceed to the provider.
// classifier.dev never rewrites user text; it returns decisions only.
// ---------------------------------------------------------------------------
const TRIAGE_TAXONOMY = [
    "correctness",
    "clarity",
    "conciseness",
    "engagement",
    "tone",
    "consistency",
    "structure",
    "word-choice",
    "style",
    "other",
];
const DEFAULT_CLASSIFIER_SETTINGS_VALUE = {
    // Off unless the user configures an endpoint. See DEFAULT_CLASSIFIER_SETTINGS
    // in packages/types for why this must not ship as a live third-party URL.
    baseUrl: "",
    uncertainPolicy: "provider",
    timeoutMs: 8_000,
    maxExcerptChars: 500,
};
function validateClassifierUrl(baseUrl) {
    let parsed;
    try {
        parsed = new URL(String(baseUrl || "").trim());
    }
    catch {
        throw new ClassifierError("invalid-url", "Enter a valid classifier URL, including https://.");
    }
    const localHost = ["localhost", "127.0.0.1", "::1"].includes(parsed.hostname);
    if (parsed.username || parsed.password || parsed.hash) {
        throw new ClassifierError("invalid-url", "Classifier URLs cannot contain credentials or fragments.");
    }
    if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && localHost)) {
        throw new ClassifierError("insecure-url", "Use HTTPS for classifier URLs. HTTP is allowed only for localhost development.");
    }
    return parsed;
}
function endpointForClassifier(baseUrl) {
    const parsed = validateClassifierUrl(baseUrl);
    const path = parsed.pathname.replace(/\/+$/u, "");
    if (path.endsWith("/classify"))
        parsed.pathname = path;
    else if (path.endsWith("/v1"))
        parsed.pathname = path + "/classify";
    else
        parsed.pathname = path + "/v1/classify";
    return parsed.toString();
}
function classifierErrorForStatus(status) {
    if (status === 401 || status === 403)
        return new ClassifierError("unauthorized", "The classifier rejected this API key.", status);
    if (status === 400)
        return new ClassifierError("invalid-request", "The classifier rejected the request shape or labels.", status);
    if (status === 404)
        return new ClassifierError("invalid-url", "The classifier endpoint was not found.", status);
    if (status === 429)
        return new ClassifierError("rate-limited", "The classifier is rate-limiting requests. Local checks remain available.", status);
    if (status >= 500)
        return new ClassifierError("network", "The classifier service is temporarily unavailable.", status);
    return new ClassifierError("unknown", `The classifier returned an error (${status}).`, status);
}
const LOCAL_TO_TRIAGE = {
    spelling: "correctness",
    grammar: "correctness",
    punctuation: "correctness",
    capitalization: "correctness",
    clarity: "clarity",
    conciseness: "conciseness",
    repetition: "conciseness",
    tone: "tone",
    consistency: "consistency",
    "sentence structure": "structure",
    readability: "structure",
    "word choice": "word-choice",
    formality: "style",
    fluency: "style",
    "passive voice": "style",
};
function mapLocalCategoryToTriage(category) {
    return LOCAL_TO_TRIAGE[category] ?? "other";
}
function normaliseTriageCategory(value) {
    const raw = String(value ?? "").toLocaleLowerCase().trim().replace(/_/gu, "-").replace(/\s+/gu, "-");
    const aliases = {
        "correctness": "correctness",
        "grammar": "correctness",
        "spelling": "correctness",
        "clarity": "clarity",
        "conciseness": "conciseness",
        "concise": "conciseness",
        "engagement": "engagement",
        "tone": "tone",
        "consistency": "consistency",
        "structure": "structure",
        "sentence-structure": "structure",
        "word-choice": "word-choice",
        "wordchoice": "word-choice",
        "word": "word-choice",
        "style": "style",
        "other": "other",
        "unknown": "other",
        "": "other",
    };
    return aliases[raw] ?? "other";
}
function normaliseTriageDecision(value) {
    const raw = String(value ?? "").toLocaleLowerCase().trim().replace(/[\s_]+/gu, "-");
    if (["ai-needed", "ai-needed ", "need-ai", "needs-ai", "ai", "needs-review", "requires-ai"].includes(raw))
        return "ai-needed";
    if (["locally-sufficient", "locally-sufficient ", "local", "sufficient", "local-only", "no-ai"].includes(raw))
        return "locally-sufficient";
    if (["uncertain", "unsure", "unknown", "other", "fallback"].includes(raw))
        return "uncertain";
    return null;
}
/** Minimise transmitted text: truncate to a word boundary and redact structured tokens. */
function redactExcerptForClassifier(text) {
    return String(text || "")
        .replace(/-----BEGIN (?:(?:RSA|EC|DSA|OPENSSH) )?PRIVATE KEY-----[\s\S]*?-----END (?:(?:RSA|EC|DSA|OPENSSH) )?PRIVATE KEY-----/gu, "[private-key]")
        .replace(/-----BEGIN PGP PRIVATE KEY BLOCK-----[\s\S]*?-----END PGP PRIVATE KEY BLOCK-----/gu, "[private-key]")
        .replace(/-----BEGIN (?:(?:RSA|EC|DSA|OPENSSH) )?PRIVATE KEY-----[\s\S]*/gu, "[private-key]")
        .replace(/-----BEGIN PGP PRIVATE KEY BLOCK-----[\s\S]*/gu, "[private-key]")
        .replace(/\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis):\/\/[^\s<>"']+/giu, "[connection-string]")
        .replace(/https?:\/\/[^\s<>"']+/giu, "[url]")
        .replace(/\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b/giu, "[email]")
        .replace(/["“'](?:sk[-_][A-Za-z0-9_-]{8,}|[A-Za-z0-9+/=_-]{24,})["”']/gu, "[quoted-secret]")
        .replace(/\b(?:sk|pk|ghp|xox[baprs])[-_][A-Za-z0-9_-]{8,}\b/gu, "[token]")
        .replace(/\b(?:github_pat|npm)_[A-Za-z0-9_-]{12,}\b/gu, "[token]")
        .replace(/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/gu, "[token]")
        .replace(/\bAIza[0-9A-Za-z_-]{20,}\b/gu, "[token]")
        .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/giu, "[bearer-token]")
        .replace(/\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\b/gu, "[jwt]")
        .replace(/\b(?:api[_ -]?key|access[_ -]?token|secret|password|authorization)\s*[:=]\s*["']?[A-Za-z0-9_./+=:-]{6,}["']?/giu, "[secret]")
        .replace(/\b(?:GPT|Claude|Gemini|Llama|OpenAI)\s*[-_ ]?\d+[A-Za-z]?(?:\.\d+){0,3}(?:[-_][A-Za-z0-9]+)?\b/giu, "[model]")
        .replace(/\b[\w.-]+\.(?:pdf|docx?|xlsx?|csv|tsv|json|xml|md|png|jpe?g|zip|tar|gz)\b/giu, "[filename]")
        .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/giu, "[uuid]")
        .replace(/\b(?:v|version|release)[-_]?\d+(?:\.\d+){0,3}\b/giu, "[version]")
        .replace(/\b(?:id|ticket|ref(?:erence)?|case|order|invoice|account|request)[\s:#=-]+(?=[A-Za-z0-9_/-]*[0-9_-][A-Za-z0-9_/-]*\b)[A-Za-z0-9][A-Za-z0-9_/-]{2,}\b/giu, "[identifier]")
        .replace(/\b[A-Z]{2,}(?:[-_][A-Z0-9]{2,})+\b/gu, "[identifier]")
        .replace(/(?:£|\$|€|¥|₹)\s?\d{1,3}(?:,\d{3})*(?:\.\d+)?|\b\d+(?:[.,]\d+)?\s?(?:USD|GBP|EUR|JPY)\b/giu, "[currency]")
        .replace(/\b\d+(?:[.,]\d+)?\s?%/gu, "[percentage]")
        .replace(/\b(?:\d{4}-\d{2}-\d{2}|\d{1,2}\s+(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d{4}|(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d{1,2},\s+\d{4})\b/giu, "[date]")
        .replace(/\b(?:\+?\d[\d().\s-]{7,}\d)\b/gu, "[phone]")
        .replace(/\b\d{6,}\b/gu, "[number]");
}
function buildClassifierExcerpt(chunkText, maxChars = CLASSIFIER_MAX_EXCERPT_CHARS) {
    const redacted = redactExcerptForClassifier(chunkText).trim();
    const limit = Math.max(80, Math.min(2_000, maxChars));
    if (redacted.length <= limit)
        return redacted;
    const sliced = redacted.slice(0, limit);
    const boundary = sliced.search(/\s[^\s]*$/u);
    return (boundary > limit * 0.6 ? sliced.slice(0, boundary) : sliced).trim();
}
const VAGUE_OR_FILLER_PATTERN = /\b(thing|things|stuff|somehow|various|aspects|actually|basically|just|really|quite|very|perhaps|simply|somewhat|obviously|extremely|incredibly|totally|absolutely)\b/iu;
const WORDINESS_PATTERN = /\b(in order to|at this point in time|due to the fact that|a number of|in the event that|for the purpose of|in close proximity to|make a decision|made a decision|come to a conclusion|at the end of the day|think outside the box|low-hanging fruit|moving forward|game changer)\b/iu;
const PASSIVE_PATTERN = /\b(?:was|were|is|are|be|been|being)\s+(?:being\s+)?[\p{L}]+(?:ed|en)\b/iu;
const HEDGE_PATTERN = /\b(might|maybe|perhaps|possibly|uncertain|sort of|kind of)\b/iu;
const SHORT_AMBIGUITY_PATTERN = /\b(clear|ready|complete|completed|approved|reviewed|recorded|stored|available|open|done|fine|good)\b/iu;
const LEGAL_REVIEW_PATTERN = /\b(subject to|shall|attached schedule|agreed period|retain evidence|supplier)\b/iu;
const ABSOLUTE_TONE_PATTERN = /\b(without exception|completely and irreversibly|entire project will fail|best .* ever)\b/iu;
const SEMANTIC_REVIEW_PATTERN = /\b(?:not made explicit|harder to distinguish|does not explain|doesn't explain|without explaining|decision rule|may not know what action|no indication|does not distinguish|wrong mental model|combined meaning|without (?:signalling|signaling)|what the [^.!?]{0,60} meant|unsure whether|could reasonably assume|could interpret|could change [^.!?]{0,60} conclusion|change in recommendation|how [^.!?]{0,60} relate|without variation|direct address|same [^.!?]{0,60} different)\b/iu;
const PROTECTED_TOKEN_PATTERN = /https?:\/\/|[\w.+-]+@[\w.-]+\.[a-z]{2,}|\b[\w.-]+\.(?:pdf|docx?|xlsx?|csv|tsv|json|xml|md|png|jpe?g|zip|tar|gz)\b|(?:\u00a3|\$|\u20ac|\u00a5|\u20b9)\s?\d|\b\d+(?:[.,]\d+)?\s?%/iu;
function hasSemanticReviewSignal(text) {
    const value = String(text || "");
    if (SEMANTIC_REVIEW_PATTERN.test(value) || LEGAL_REVIEW_PATTERN.test(value) || ABSOLUTE_TONE_PATTERN.test(value))
        return true;
    const hasDiscourse = /\b(?:but|although|yet|however|while|without|so that|even though|rather than|which)\b/iu.test(value);
    const hasMeaningSignal = /\b(?:meaning|relationship|distinguish|explain|assume|interpret|conclusion|claims|recommendation|cause|importance|relate|variation)\b/iu.test(value);
    return hasDiscourse && hasMeaningSignal;
}
function collectChunkSignals(chunkText, issuesInChunk) {
    const sentences = String(chunkText || "").split(/(?<=[.!?…])\s+|\n+/u);
    const hasLongSentence = sentences.some((sentence) => sentence.trim().split(/\s+/u).filter(Boolean).length > 32);
    const hasVagueOrFiller = VAGUE_OR_FILLER_PATTERN.test(chunkText) || WORDINESS_PATTERN.test(chunkText) || HEDGE_PATTERN.test(chunkText);
    const hasPassiveOrWordiness = PASSIVE_PATTERN.test(chunkText) || WORDINESS_PATTERN.test(chunkText);
    return {
        localIssueCount: issuesInChunk.length,
        localCategories: [...new Set(issuesInChunk.map((issue) => issue.category))],
        hasLongSentence,
        hasVagueOrFiller,
        hasPassiveOrWordiness,
    };
}
function goalSupportsEngagementReview(goals) {
    return goals?.intent === "persuade" || goals?.audience === "casual" || goals?.tone === "friendly";
}
function goalAllowsPassiveConstruction(goals) {
    if (!goals || goals.audience === "casual" || goals.tone === "casual" || goals.intent === "persuade")
        return false;
    return ["academic", "professional", "technical"].includes(goals.audience) || goals.intent === "describe";
}
function inferTriageCategories(chunkText, issuesInChunk, goals) {
    const mapped = issuesInChunk.map((issue) => mapLocalCategoryToTriage(issue.category));
    const signals = collectChunkSignals(chunkText, issuesInChunk);
    const extra = [];
    if (signals.hasLongSentence)
        extra.push("structure");
    if (signals.hasVagueOrFiller)
        extra.push("clarity");
    if (signals.hasPassiveOrWordiness)
        extra.push("style");
    if (issuesInChunk.length === 0 && chunkText.trim().split(/\s+/u).length > 25 && goalSupportsEngagementReview(goals))
        extra.push("engagement");
    if (HEDGE_PATTERN.test(chunkText))
        extra.push("tone");
    if (issuesInChunk.filter((issue) => issue.ruleId === "dialect-spelling").length >= 2)
        extra.push("consistency");
    const merged = [...new Set([...mapped, ...extra])];
    return merged.length ? merged.slice(0, 4) : ["other"];
}
/** Local-first heuristic: decide whether a chunk is unresolved/ambiguous and may need AI. */
function isChunkUnresolved(chunkText, issuesInChunk, goals) {
    const text = String(chunkText || "");
    const trimmed = text.trim();
    const categories = inferTriageCategories(text, issuesInChunk, goals);
    const semanticReviewSignal = hasSemanticReviewSignal(text);
    const hasDialectConflict = issuesInChunk.filter((issue) => issue.ruleId === "dialect-spelling").length >= 2;
    const shortCorrectionOnly = issuesInChunk.length > 0
        && issuesInChunk.every((issue) => ["spelling", "grammar", "punctuation", "capitalization"].includes(issue.category))
        && issuesInChunk.every((issue) => Number.isFinite(issue.confidence) && (issue.confidence ?? 0) >= 0.8);
    if (/^clean so far\.?$/iu.test(trimmed)) {
        return { unresolved: false, reasons: ["explicit-clean-status"], categories: [] };
    }
    if (PROTECTED_TOKEN_PATTERN.test(text)) {
        return { unresolved: true, reasons: ["protected-token-review"], categories: categories.length ? categories : ["other"] };
    }
    if (hasDialectConflict) {
        return { unresolved: true, reasons: ["dialect-consistency-review"], categories: [...new Set([...categories, "consistency"])] };
    }
    if (trimmed.length < 20) {
        const wordCount = trimmed.split(/\s+/u).filter(Boolean).length;
        if (shortCorrectionOnly) {
            return { unresolved: false, reasons: ["short-correction-only-local"], categories: [] };
        }
        if (issuesInChunk.length || (trimmed.match(/[.!?]/gu) ?? []).length >= 2 || (wordCount <= 5 && SHORT_AMBIGUITY_PATTERN.test(trimmed))) {
            return { unresolved: true, reasons: ["short-fragment"], categories: ["structure"] };
        }
        return { unresolved: false, reasons: ["too-short"], categories: [] };
    }
    const signals = collectChunkSignals(text, issuesInChunk);
    const wordCount = trimmed.split(/\s+/u).filter(Boolean).length;
    if (shortCorrectionOnly && wordCount <= 5) {
        return { unresolved: false, reasons: ["short-correction-only-local"], categories: [] };
    }
    if (wordCount <= 5 && SHORT_AMBIGUITY_PATTERN.test(trimmed)) {
        return { unresolved: true, reasons: ["short-fragment"], categories: ["structure"] };
    }
    if (!issuesInChunk.length) {
        if (semanticReviewSignal) {
            return { unresolved: true, reasons: ["semantic-ambiguity-signals"], categories: categories.length ? categories : ["clarity"] };
        }
        if (signals.hasLongSentence || signals.hasVagueOrFiller || signals.hasPassiveOrWordiness) {
            return { unresolved: true, reasons: ["no-local-issues-but-ambiguous-signals"], categories };
        }
        const words = wordCount;
        if (words > 40 || /[;:—–]/.test(trimmed) || HEDGE_PATTERN.test(trimmed)) {
            return { unresolved: true, reasons: ["long-or-nuanced-clean-text"], categories };
        }
        // Low-engagement clean text: longer, no direct address, no questions.
        // Needs AI for engagement/structure even when local finds nothing.
        if (words > 25 && goalSupportsEngagementReview(goals) && !/\b(you|we|our|your|us|\?)\b/iu.test(trimmed)) {
            return { unresolved: true, reasons: ["low-engagement-clean-text"], categories: categories.length ? categories : ["engagement"] };
        }
        return { unresolved: false, reasons: ["clean"], categories: [] };
    }
    const correctnessOnly = issuesInChunk.every((issue) => ["spelling", "grammar", "punctuation", "capitalization"].includes(issue.category));
    const correctnessConfidenceSafe = issuesInChunk.every((issue) => Number.isFinite(issue.confidence) && (issue.confidence ?? 0) >= 0.8);
    const passiveOnlyOrCorrectness = issuesInChunk.every((issue) => ["spelling", "grammar", "punctuation", "capitalization", "passive voice"].includes(issue.category));
    if (semanticReviewSignal) {
        return { unresolved: true, reasons: ["semantic-ambiguity-signals"], categories };
    }
    if (goalAllowsPassiveConstruction(goals)
        && passiveOnlyOrCorrectness
        && issuesInChunk.some((issue) => issue.category === "passive voice")
        && !signals.hasLongSentence
        && !signals.hasVagueOrFiller) {
        return { unresolved: false, reasons: ["goal-aligned-passive"], categories: [] };
    }
    const hasLowConfidence = issuesInChunk.some((issue) => !Number.isFinite(issue.confidence) || issue.confidence < 0.85);
    if (correctnessOnly && correctnessConfidenceSafe && !signals.hasLongSentence && !signals.hasVagueOrFiller && !signals.hasPassiveOrWordiness) {
        return { unresolved: false, reasons: ["correction-only-local-confidence"], categories: [] };
    }
    if (hasLowConfidence) {
        return { unresolved: true, reasons: ["low-confidence-local"], categories };
    }
    const needsDepth = issuesInChunk.some((issue) => ["clarity", "tone", "consistency", "sentence structure", "readability", "fluency", "word choice", "formality"].includes(issue.category));
    if (needsDepth) {
        return { unresolved: true, reasons: ["needs-semantic-depth"], categories };
    }
    if (signals.hasLongSentence || signals.hasVagueOrFiller || signals.hasPassiveOrWordiness) {
        const onlyHighConfidenceCorrectness = issuesInChunk.every((issue) => ["spelling", "grammar", "punctuation", "capitalization"].includes(issue.category) && (issue.confidence ?? 0) >= 0.9);
        if (!onlyHighConfidenceCorrectness) {
            return { unresolved: true, reasons: ["ambiguous-signals-with-style-issues"], categories };
        }
        // High-confidence correctness-only issues with ambiguous signals can still
        // benefit from a tone/structure check, but local fixes suffice for the
        // immediate pass. Keep locally sufficient to avoid extra cloud calls.
        return { unresolved: false, reasons: ["high-confidence-correctness-only"], categories: [] };
    }
    const onlyHighConfidenceCorrectness = issuesInChunk.every((issue) => ["spelling", "grammar", "punctuation", "capitalization"].includes(issue.category) && (issue.confidence ?? 0) >= 0.9);
    if (onlyHighConfidenceCorrectness) {
        return { unresolved: false, reasons: ["high-confidence-correctness-only"], categories: [] };
    }
    return { unresolved: true, reasons: ["mixed-issues"], categories };
}
function selectTriageCandidates(chunks, localIssues, goals) {
    return chunks.map((chunk) => {
        const issues = localIssues.filter((issue) => issue.start < chunk.endOffset && issue.end > chunk.startOffset);
        return { chunk, issues, assessment: isChunkUnresolved(chunk.text, issues, goals) };
    });
}
function buildClassifierInputs(candidates, maxExcerptChars = CLASSIFIER_MAX_EXCERPT_CHARS) {
    return candidates
        .filter((candidate) => candidate.assessment.unresolved)
        .map((candidate) => {
        const signals = collectChunkSignals(candidate.chunk.text, candidate.issues);
        return {
            chunkId: candidate.chunk.id,
            excerpt: buildClassifierExcerpt(candidate.chunk.text, maxExcerptChars),
            startOffset: candidate.chunk.startOffset,
            endOffset: candidate.chunk.endOffset,
            signals: {
                localIssueCount: signals.localIssueCount,
                localCategories: signals.localCategories,
                hasLongSentence: signals.hasLongSentence,
                hasVagueOrFiller: signals.hasVagueOrFiller,
                hasPassiveOrWordiness: signals.hasPassiveOrWordiness,
            },
            categories: candidate.assessment.categories,
        };
    });
}
function normaliseClassifierLabel(value) {
    return value.trim().toLocaleLowerCase().replace(/\s+/gu, " ");
}
function getTriageLabels(formulationId = TRIAGE_LABEL_FORMULATION_ID) {
    return TRIAGE_LABEL_FORMULATIONS[formulationId] ?? CLASSIFIER_TRIAGE_LABELS;
}
function isKnownClassifierLabel(value, labels = CLASSIFIER_TRIAGE_LABELS) {
    const normalised = normaliseClassifierLabel(value);
    return labels.some((label) => normaliseClassifierLabel(label) === normalised);
}
function mapClassifierLabel(label, confidence, labels = CLASSIFIER_TRIAGE_LABELS, thresholds = TRIAGE_CONFIDENCE_THRESHOLDS) {
    const normalised = normaliseClassifierLabel(label);
    const localLabel = normaliseClassifierLabel(labels[0]);
    const aiLabel = normaliseClassifierLabel(labels[1]);
    if (normalised === localLabel && confidence >= thresholds.locallySufficient)
        return "locally-sufficient";
    if (normalised === aiLabel && confidence >= thresholds.aiNeeded)
        return "ai-needed";
    return "uncertain";
}
/**
 * Validate the classifier.dev response contract. Results are deliberately
 * paired by response order: classifier.dev returns one result per input and
 * does not know Draftwise chunk IDs.
 */
function parseClassifierDecisions(value, expectedInputs, labels = CLASSIFIER_TRIAGE_LABELS, thresholds = TRIAGE_CONFIDENCE_THRESHOLDS) {
    const rawList = isRecord(value) && Array.isArray(value.results)
        ? value.results
        : Array.isArray(value)
            ? value
            : [];
    return rawList.slice(0, expectedInputs.length).map((raw, index) => {
        if (!isRecord(raw) || typeof raw.label !== "string")
            return null;
        const confidenceRaw = raw.confidence;
        if (typeof confidenceRaw !== "number" || !Number.isFinite(confidenceRaw))
            return null;
        const confidence = Math.max(0, Math.min(1, confidenceRaw));
        const label = raw.label.trim();
        if (!label)
            return null;
        const input = expectedInputs[index];
        const decision = mapClassifierLabel(label, confidence, labels, thresholds);
        return {
            chunkId: input.chunkId,
            decision,
            label,
            categories: input.categories.length ? input.categories : ["other"],
            confidence,
            reason: ("classifier.dev label: " + label).slice(0, 300),
            fallback: !isKnownClassifierLabel(label, labels),
        };
    });
}
async function requestClassifierDecisions(inputs, settings, options = {}) {
    if (!inputs.length)
        return [];
    const endpoint = endpointForClassifier(settings.baseUrl);
    const labels = getTriageLabels(options.labelFormulationId);
    const timeoutMs = Math.max(1_000, Math.min(30_000, options.timeoutMs ?? settings.timeoutMs ?? 8_000));
    const timeoutController = new AbortController();
    const timeout = setTimeout(() => timeoutController.abort(), timeoutMs);
    const cancel = () => timeoutController.abort();
    options.signal?.addEventListener("abort", cancel, { once: true });
    try {
        const headers = { "Content-Type": "application/json" };
        const apiKey = settings.apiKey?.trim();
        if (apiKey)
            headers.Authorization = "Bearer " + apiKey;
        const response = await fetchWithRetry(() => fetch(endpoint, {
            method: "POST",
            signal: timeoutController.signal,
            headers,
            body: JSON.stringify({
                inputs: inputs.map((input) => input.excerpt),
                labels,
                instructions: "Choose exactly one label for each input. Return results in the same order as inputs. Do not rewrite or quote the input.",
            }),
        }), { service: "classifier", signal: timeoutController.signal, onRequest: options.onRequest, onRetry: options.onRetry });
        if (!response.ok)
            throw classifierErrorForStatus(response.status);
        let responseText;
        try {
            const body = await readResponseTextLimited(response, 500_000);
            if (body.truncated)
                throw new ClassifierError("invalid-json", "The classifier response was too large.");
            responseText = body.text;
        }
        catch (error) {
            if (error instanceof ClassifierError)
                throw error;
            throw new ClassifierError("invalid-json", "The classifier returned an unreadable response.");
        }
        let payload;
        try {
            payload = JSON.parse(responseText);
        }
        catch {
            throw new ClassifierError("invalid-json", "The classifier returned invalid JSON.");
        }
        const parsed = parseClassifierDecisions(payload, inputs, labels, options.thresholds);
        return parsed.length < inputs.length
            ? [...parsed, ...Array.from({ length: inputs.length - parsed.length }, () => null)]
            : parsed;
    }
    catch (error) {
        if (error instanceof ClassifierError)
            throw error;
        if (options.signal?.aborted)
            throw error;
        if (error instanceof DOMException && error.name === "AbortError")
            throw new ClassifierError("timeout", "The classifier took too long to respond.");
        if (error instanceof TypeError)
            throw new ClassifierError("cors", "The classifier could not be reached.");
        throw new ClassifierError("unknown", "The classifier request failed.");
    }
    finally {
        clearTimeout(timeout);
        options.signal?.removeEventListener("abort", cancel);
    }
}
function fallbackDecision(input, reason) {
    return {
        chunkId: input.chunkId,
        decision: "ai-needed",
        categories: input.categories.length ? input.categories : ["other"],
        confidence: 0.65,
        reason: reason.slice(0, 300),
        fallback: true,
    };
}
function buildTriageMetrics(chunks, decisions, candidateChunks, uncertainPolicy, classifierRequests, classifiedChunks, classifierFailures, omittedClassifierResults, providerRequests = 0, providerHttpRequests = providerRequests, classifierHttpRequests = classifierRequests, classifierRetries = 0, classifierRetryDelayMs = 0) {
    const providerChunks = decisions.filter((decision) => decision.decision === "ai-needed" || (decision.decision === "uncertain" && uncertainPolicy === "provider")).length;
    const decisionCount = decisions.length;
    const confidentLocalChunks = decisions.filter((decision) => decision.decision === "locally-sufficient").length;
    const confidentAiChunks = decisions.filter((decision) => decision.decision === "ai-needed" && !decision.fallback).length;
    const uncertainChunks = decisions.filter((decision) => decision.decision === "uncertain").length;
    const fallbackChunks = decisions.filter((decision) => decision.fallback).length;
    return {
        candidateChunks,
        classifierRequests,
        classifierHttpRequests,
        classifiedChunks,
        locallySufficientChunks: confidentLocalChunks,
        aiNeededChunks: decisions.filter((decision) => decision.decision === "ai-needed").length,
        uncertainChunks,
        classifierFailures,
        omittedClassifierResults,
        providerRequests,
        providerHttpRequests,
        providerChunks,
        avoidedProviderChunks: Math.max(0, chunks.length - providerChunks),
        confidentLocalRate: decisionCount ? confidentLocalChunks / decisionCount : 0,
        confidentAiRate: decisionCount ? confidentAiChunks / decisionCount : 0,
        uncertainRate: decisionCount ? uncertainChunks / decisionCount : 0,
        fallbackRate: decisionCount ? fallbackChunks / decisionCount : 0,
        actualProviderAvoidanceRate: chunks.length ? Math.max(0, chunks.length - providerChunks) / chunks.length : 1,
        classifierRetries,
        classifierRetryDelayMs,
    };
}
/** Local-first triage: local rules, optional classifier.dev gate, then provider only when policy allows. */
async function triageChunks(chunks, localIssues, options = {}) {
    const assessed = selectTriageCandidates(chunks, localIssues, options.goals);
    const locallySufficient = assessed.filter((item) => !item.assessment.unresolved);
    const inputs = buildClassifierInputs(assessed, options.maxExcerptChars ?? CLASSIFIER_MAX_EXCERPT_CHARS);
    const decisions = locallySufficient.map((item) => ({
        chunkId: item.chunk.id,
        decision: "locally-sufficient",
        categories: [],
        confidence: 0.9,
        reason: "locally sufficient: " + (item.assessment.reasons.join(",") || "clean"),
    }));
    if (!inputs.length) {
        return {
            decisions,
            candidateCount: 0,
            metrics: buildTriageMetrics(chunks, decisions, 0, options.uncertainPolicy ?? "provider", 0, 0, 0, 0),
        };
    }
    const classifier = options.classifier;
    if (!classifier?.baseUrl?.trim()) {
        // No classifier endpoint is configured: unresolved candidates are sent to the provider.
        for (const input of inputs) {
            decisions.push({
                chunkId: input.chunkId,
                decision: "ai-needed",
                categories: input.categories,
                confidence: 0.65,
                reason: "heuristic unresolved; classifier unavailable",
                fallback: true,
            });
        }
        return {
            decisions,
            candidateCount: inputs.length,
            metrics: buildTriageMetrics(chunks, decisions, inputs.length, options.uncertainPolicy ?? "provider", 0, 0, 0, 0),
        };
    }
    const inputBatches = [];
    const batchSize = Math.max(1, Math.min(CLASSIFIER_MAX_BATCH_CHUNKS, Math.floor(options.classifierBatchSize ?? CLASSIFIER_MAX_BATCH_CHUNKS)));
    for (let offset = 0; offset < inputs.length; offset += batchSize) {
        inputBatches.push(inputs.slice(offset, offset + batchSize));
    }
    let classifierRequests = 0;
    let classifierHttpRequests = 0;
    let classifierRetries = 0;
    let classifierRetryDelayMs = 0;
    try {
        const results = [];
        for (const inputBatch of inputBatches) {
            classifierRequests += 1;
            results.push(...await requestClassifierDecisions(inputBatch, classifier, {
                signal: options.signal,
                timeoutMs: options.timeoutMs ?? classifier.timeoutMs,
                labelFormulationId: options.labelFormulationId,
                thresholds: options.thresholds,
                onRequest: () => { classifierHttpRequests += 1; },
                onRetry: (observation) => {
                    classifierRetries += 1;
                    classifierRetryDelayMs += observation.delayMs;
                },
            }));
        }
        let omittedClassifierResults = 0;
        for (let index = 0; index < inputs.length; index += 1) {
            const input = inputs[index];
            const found = results[index];
            if (found)
                decisions.push(found);
            else {
                omittedClassifierResults += 1;
                decisions.push(fallbackDecision(input, "classifier omitted a result; provider review required"));
            }
        }
        return {
            decisions,
            candidateCount: inputs.length,
            metrics: buildTriageMetrics(chunks, decisions, inputs.length, options.uncertainPolicy ?? "provider", classifierRequests, results.filter((result) => result !== null).length, 0, omittedClassifierResults, 0, 0, classifierHttpRequests, classifierRetries, classifierRetryDelayMs),
        };
    }
    catch (error) {
        if (options.signal?.aborted)
            throw error;
        // A classifier outage is observable and never silently downgrades the unresolved work.
        for (const input of inputs) {
            const message = error instanceof ClassifierError ? error.message : "classifier unavailable";
            const code = error instanceof ClassifierError ? " [" + error.code + "]" : "";
            decisions.push(fallbackDecision(input, "classifier failure" + code + ": " + message + "; provider review required"));
        }
        return {
            decisions,
            candidateCount: inputs.length,
            metrics: buildTriageMetrics(chunks, decisions, inputs.length, options.uncertainPolicy ?? "provider", classifierRequests, 0, 1, 0, 0, 0, classifierHttpRequests, classifierRetries, classifierRetryDelayMs),
        };
    }
}
function filterChunksForProvider(chunks, decisions, uncertainPolicy = "provider") {
    const byId = new Map(decisions.map((decision) => [decision.chunkId, decision]));
    return chunks.filter((chunk) => {
        const decision = byId.get(chunk.id);
        if (!decision)
            return false;
        if (decision.decision === "ai-needed")
            return true;
        if (decision.decision === "uncertain" && uncertainPolicy === "provider")
            return true;
        return false;
    });
}
/**
 * Triaged provider analysis: local first, classifier.dev gate, expensive AI only when required.
 * Preserves incremental ranges via chunk ids and absolute offset mapping.
 */
async function analyzeWithTriage(text, goals, settings, options = {}) {
    const startedAt = providerAnalysisNow();
    const preferences = options.preferences;
    const local = options.localAnalysis ?? analyzeLocally(text, preferences, goals);
    // Whole-document context, so the model reads a chunk as part of an argument
    // rather than an isolated passage. Built locally: no extra network call, and
    // it is the same outline the writer already sees in the app.
    const outline = options.outline ?? buildDocumentOutline(text, local.stats);
    const alreadyFound = [...new Set(local.issues.map((issue) => issue.ruleId))];
    const changed = options.changedRange && text.length > options.changedRange.start
        ? expandRangeToContext(text, options.changedRange, options.contextWindow ?? 320)
        : null;
    const chunks = createAnalysisChunks(text, {
        maxChars: options.maxChunkChars ?? 8_000,
        contextWindow: options.contextWindow ?? 320,
        startOffset: changed?.start,
        endOffset: changed?.end,
    });
    if (!chunks.length)
        return { ...local, analysedText: text, source: "local" };
    const triageEnabled = options.triageEnabled !== false;
    if (!triageEnabled) {
        return analyzeWithProvider(text, goals, settings, options);
    }
    const uncertainPolicy = options.uncertainPolicy ?? options.classifier?.uncertainPolicy ?? "provider";
    const triage = await triageChunks(chunks, local.issues, {
        signal: options.signal,
        classifier: options.classifier ?? null,
        uncertainPolicy,
        labelFormulationId: options.labelFormulationId,
        thresholds: options.triageThresholds,
        goals,
        classifierBatchSize: options.classifierBatchSize,
        maxExcerptChars: options.classifier?.maxExcerptChars,
        timeoutMs: options.classifierTimeoutMs ?? options.classifier?.timeoutMs,
    });
    const aiChunks = filterChunksForProvider(chunks, triage.decisions, uncertainPolicy);
    const providerMetrics = createProviderRequestMetrics();
    if (!aiChunks.length) {
        const stats = getWritingStats(text);
        const diagnostics = createAnalysisDiagnostics(local.issues.length, startedAt, "provider", triageDiagnostics(triage.metrics, providerMetrics));
        return {
            ...local,
            analysedText: text,
            issues: mergeAnalysisIssues([...local.issues]),
            scores: scoreWriting(stats, local.issues, goals, text),
            stats,
            source: "local",
            changedRange: options.changedRange ?? undefined,
            triage: {
                decisions: triage.decisions,
                metrics: triage.metrics,
                coverage: { candidateChunks: triage.candidateCount, providerChunks: 0, skippedDueToLimit: 0 },
            },
            aiCoverage: { requestedChunks: 0, attemptedChunks: 0, successfulChunks: 0, failedChunks: 0, skippedChunks: 0 },
            ...(diagnostics ? { diagnostics } : {}),
        };
    }
    const workload = selectProviderWorkload(aiChunks, { ...options, triageDecisions: triage.decisions });
    if (!workload.selected.length) {
        const stats = getWritingStats(text);
        const diagnostics = createAnalysisDiagnostics(local.issues.length, startedAt, "provider", triageDiagnostics(triage.metrics, providerMetrics));
        return {
            ...local,
            analysedText: text,
            issues: mergeAnalysisIssues([...local.issues]),
            scores: scoreWriting(stats, local.issues, goals, text),
            stats,
            source: "local",
            changedRange: options.changedRange ?? undefined,
            triage: {
                decisions: triage.decisions,
                metrics: {
                    ...triage.metrics,
                    providerRequests: 0,
                    providerHttpRequests: 0,
                    providerChunks: 0,
                    avoidedProviderChunks: Math.max(0, chunks.length),
                    actualProviderAvoidanceRate: chunks.length ? 1 : 1,
                },
                coverage: { candidateChunks: triage.candidateCount, providerChunks: 0, skippedDueToLimit: workload.skipped },
            },
            aiCoverage: { requestedChunks: aiChunks.length, attemptedChunks: 0, successfulChunks: 0, failedChunks: 0, skippedChunks: workload.skipped },
            ...(diagnostics ? { diagnostics } : {}),
        };
    }
    const settled = await mapWithConcurrency(workload.selected, async (chunk) => {
        const messages = [
            { role: "system", content: "You are a privacy-first writing assistant. Do not return HTML, markdown, or secrets." },
            { role: "user", content: analysisPrompt(chunk, goals, preferences, outline, alreadyFound) },
        ];
        recordProviderRequest(providerMetrics, settings, messages);
        return {
            chunk,
            response: await requestProvider(settings, messages, options.signal, options.timeoutMs, providerRequestObservers(providerMetrics)),
        };
    }, { concurrency: options.providerConcurrency, signal: options.signal });
    const successful = settled.flatMap((result) => result.status === "fulfilled" ? [result.value] : []);
    const failed = settled.filter((result) => result.status === "rejected").length;
    if (!successful.length)
        rethrowHardProviderFailure(settled);
    const aiIssues = successful.flatMap(({ chunk, response }) => {
        return parseAnalysisIssues(response, chunk.text, chunk.id)
            .map((issue) => mapChunkIssue(issue, chunk, text))
            .filter((issue) => Boolean(issue));
    });
    const issues = mergeAnalysisIssues([...local.issues, ...aiIssues]);
    const stats = getWritingStats(text);
    const diagnostics = createAnalysisDiagnostics(issues.length, startedAt, "provider", triageDiagnostics(triage.metrics, providerMetrics));
    return {
        ...local,
        analysedText: text,
        issues,
        scores: scoreWriting(stats, issues, goals, text),
        stats,
        source: successful.length ? "local+ai" : "local",
        changedRange: options.changedRange ?? undefined,
        triage: {
            decisions: triage.decisions,
            metrics: {
                ...triage.metrics,
                providerRequests: workload.selected.length,
                providerHttpRequests: providerMetrics.httpRequests,
                providerChunks: workload.selected.length,
                avoidedProviderChunks: Math.max(0, chunks.length - workload.selected.length),
                actualProviderAvoidanceRate: chunks.length ? Math.max(0, chunks.length - workload.selected.length) / chunks.length : 1,
            },
            coverage: { candidateChunks: triage.candidateCount, providerChunks: workload.selected.length, skippedDueToLimit: workload.skipped },
        },
        aiCoverage: {
            requestedChunks: aiChunks.length,
            attemptedChunks: workload.selected.length,
            successfulChunks: successful.length,
            failedChunks: failed,
            skippedChunks: workload.skipped,
        },
        ...(diagnostics ? { diagnostics } : {}),
    };
}

return { analyzeWithProvider, analyzeWithTriage, triageChunks, parseClassifierDecisions, isChunkUnresolved, buildClassifierExcerpt, validateClassifierUrl, ClassifierError, ProviderError };
})();
globalThis.DraftwiseProvider = DraftwiseProviderModule;
})();
