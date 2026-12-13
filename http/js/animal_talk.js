import panelMarkup from "./animal_talk_panel.js";
import { createPerformanceFeedback } from "./animal_talk_feedback.js";
import { loadStylesheet, registerSources } from "./tree_sources.js";

loadStylesheet("../animal_talk.css", import.meta.url);

function randomHex(length) {
    const bytes = crypto.getRandomValues(new Uint8Array(length));
    return Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
}

function mountAnimalTalk(panel) {
    const animalName = document.getElementById("animal-talk-animal");
    const statusMessage = panel.querySelector("#status");
    const joinForm = panel.querySelector("#join-form");
    const prompt = panel.querySelector("#join-prompt");
    const answerField = panel.querySelector("#answer-field");
    const answer = panel.querySelector("#clue-answer");
    const helper = panel.querySelector("#join-helper");
    const join = joinForm.querySelector('button[type="submit"]');
    const retry = panel.querySelector("#retry-connection");
    const rules = panel.querySelector("#rules");
    const groupRules = panel.querySelector("#group-rules");
    const replayIntro = panel.querySelector("#replay-intro");
    const answerKey = "animal_talk-answer";
    answer.value = sessionStorage.getItem(answerKey) || "";
    rules.open = sessionStorage.getItem("animal_talk-rules-seen") !== "yes";
    const start = panel.querySelector("#start");
    const padGroup = panel.querySelector("#pads");
    const pads = [...padGroup.querySelectorAll("button")];
    const leave = panel.querySelector("#leave");
    const prompts = panel.querySelector("#prompts");
    const demo = panel.querySelector("#demo");
    const play = panel.querySelector("#play");
    const differentLesson = panel.querySelector("#different-lesson");
    const actions = panel.querySelector("#actions");
    const show = panel.querySelector("#show");
    const teach = panel.querySelector("#teach");
    const cancel = panel.querySelector("#cancel");
    const notice = panel.querySelector("#notice");
    const showPerformance = createPerformanceFeedback(panel.querySelector("#performance-feedback"));
    const vocabulary = panel.querySelector("#vocabulary");
    const words = panel.querySelector("#words");
    const wordsEmpty = panel.querySelector("#words-empty");
    let session = sessionStorage.getItem("animal_talk-player");
    if (!session) {
        session = randomHex(16);
        sessionStorage.setItem("animal_talk-player", session);
    }
    const standalone = panel.hasAttribute("standalone");
    let active = false;
    let updates = null;
    let state = null;
    let joinInfo = null;
    let busy = false;
    let actionUnavailable = false;
    let revision = 0;
    let reportedRound = "0";
    let roundReport = null;
    let reportRequest = null;
    let vocabularyRevision = null;
    let vocabularyLoading = false;

    async function command(action, clueAnswer, actionId) {
        const request = new AbortController();
        const timeout = setTimeout(() => request.abort(), 800);
        try {
            const personal = action === "join_answer";
            const headers = {"Content-Type": personal ? "application/json" : "application/octet-stream"};
            if (actionId) headers["X-Animal-Talk-Action"] = actionId;
            const response = await fetch("/animal_talk/" + action, {
                method: "POST",
                headers,
                signal: request.signal,
                body: personal ? JSON.stringify({session, answer: clueAnswer}) : action === "join_info" ? "" : session
            });
            return await response.json();
        } catch {
            return {result: "unavailable"};
        } finally {
            clearTimeout(timeout);
        }
    }

    async function submit(action, clueAnswer) {
        const actionId = randomHex(8);
        const before = revision;
        const originalRound = state?.round_id;
        const originalPhase = state?.phase;
        const timedTap = action.startsWith("tap/") && ["count_in", "response"].includes(originalPhase);
        let result = await command(action, clueAnswer, actionId);
        for (const delay of [150, 350, 700]) {
            if (result.result !== "unavailable") break;
            await new Promise(resolve => setTimeout(resolve, delay));
            if (!active || before !== revision) break;
            if (timedTap && (state?.round_id !== originalRound || !["count_in", "response"].includes(state?.phase))) break;
            result = await command(action, clueAnswer, actionId);
        }
        return result;
    }

    function watchState() {
        if (updates) return;
        const stream = new EventSource("/animal_talk/events/" + session);
        updates = stream;
        stream.onmessage = event => {
            if (active && stream === updates) showState(JSON.parse(event.data));
        };
    }

    function stopWatching() {
        updates?.close();
        updates = null;
    }

    function updateActionButtons() {
        const inLobby = state?.phase === "lobby";
        retry.disabled = start.disabled = join.disabled = helper.disabled =
            leave.disabled = demo.disabled = play.disabled = cancel.disabled = busy;
        replayIntro.disabled = busy || !inLobby;
        show.disabled = busy || !inLobby || !state.can_show;
        teach.disabled = busy || !inLobby || !state.can_teach || state.learned === state.vocabulary_total;
        differentLesson.disabled = busy || !state?.can_change_lesson;
        for (const button of words.querySelectorAll("button")) button.disabled = busy || !inLobby;
    }

    function setBusy(pending) {
        busy = pending;
        updateActionButtons();
    }

    function showJoinInfo(info) {
        joinInfo = info.result === "ok" ? info : null;
        const personal = Boolean(joinInfo?.prompt);
        prompt.textContent = joinInfo?.prompt || "";
        answerField.hidden = helper.hidden = !personal;
        answer.disabled = !personal;
        answer.required = personal;
        groupRules.hidden = !joinInfo?.brackets;
        if (joinInfo?.brackets) {
            for (const [index, selector] of ["#group-open", "#group-close"].entries()) {
                const [first, second] = joinInfo.brackets[index];
                panel.querySelector(selector).style.background =
                    "repeating-linear-gradient(90deg, " + first + " 0 25%, " + second + " 25% 50%)";
            }
        }
    }

    async function connect() {
        if (!active || busy) return;
        setBusy(true);
        const before = ++revision;
        try {
            const [info, status] = await Promise.all([command("join_info"), command("status")]);
            if (before !== revision) return;
            if (info.result !== "unavailable") showJoinInfo(info);
            showState(info.result === "ok" ? status : info);
        } finally {
            setBusy(false);
            if (active && !state && before !== revision) connect();
        }
    }

    function updatePerformance() {
        if (roundReport?.round_id !== state?.round_id) roundReport = null;
        const failure = state?.part_of_lesson && roundReport?.timeline && !roundReport.score.success ? roundReport : null;
        const visible = Boolean(failure && ["result", "ready"].includes(state.phase));
        showPerformance(failure, state?.player, visible);
    }

    async function fetchRoundReport() {
        const {round_id: roundId, phase} = state;
        if (!roundId || roundId === "0" || roundReport || reportRequest?.roundId === roundId ||
            phase === "count_in" || phase === "response") return;

        const request = {roundId};
        reportRequest = request;
        try {
            for (const delay of [0, 150, 350, 700]) {
                if (delay) await new Promise(resolve => setTimeout(resolve, delay));
                if (!active || reportRequest !== request || state?.round_id !== roundId) return;
                const report = await command("report");
                if (!active || reportRequest !== request || state?.round_id !== roundId) return;
                if (report.round_id === roundId && ["complete", "cancelled"].includes(report.result)) {
                    roundReport = report;
                    if (reportedRound !== roundId) {
                        reportedRound = roundId;
                        console.info("Animal Talk round", report);
                    }
                    updatePerformance();
                    return;
                }
            }
        } finally {
            if (reportRequest === request) reportRequest = null;
        }
    }


    function showAnimal(name = "") {
        if (!animalName || animalName.textContent === name) return;
        animalName.textContent = name;
        animalName.title = name;
        animalName.hidden = !name;
    }

    function showState(result) {
        if (result.result === "unavailable" && state) {
            actionUnavailable = true;
            statusMessage.textContent = "Couldn’t reach the tree. Try again.";
            start.hidden = !standalone;
            return;
        }
        actionUnavailable = false;
        if (result.result !== "ok") {
            stopWatching();
            state = null;
            reportRequest = null;
            updatePerformance();
            showAnimal();
            const mayJoin = joinInfo && ["join_required", "full"].includes(result.result);
            joinForm.hidden = !mayJoin;
            start.hidden = !standalone || result.result !== "unavailable";
            retry.hidden = Boolean(mayJoin) || !start.hidden;
            replayIntro.hidden = true;
            padGroup.hidden = leave.hidden = prompts.hidden = actions.hidden = vocabulary.hidden = true;
            vocabulary.open = false;
            vocabularyRevision = null;
            words.replaceChildren();
            statusMessage.textContent = {
                full: "All player slots are taken.",
                audio_unavailable: "The tree could not load Animal Talk’s configuration or audio.",
                unavailable: "Animal Talk is offline or inactive.",
                join_required: "Join to play Animal Talk."
            }[result.result] || "The tree could not join this session.";
            return;
        }

        if (state && BigInt(result.revision) < BigInt(state.revision)) return;
        state = result;
        showAnimal(state.can_show ? sessionStorage.getItem(answerKey) || "" : "");
        watchState();
        updatePerformance();
        fetchRoundReport();
        const phase = state.phase;
        joinForm.hidden = start.hidden = retry.hidden = true;
        replayIntro.hidden = !state.has_intro;
        leave.hidden = actions.hidden = vocabulary.hidden = false;
        padGroup.hidden = !state.part_of_lesson;
        for (const [index, pad] of pads.entries()) {
            const assignment = state.pads?.[index];
            const note = assignment?.number ?? assignment?.note;
            pad.hidden = !note;
            // Count-in taps still reach the controller as the first beat starts.
            pad.disabled = pad.hidden || !["lesson", "ready", "count_in", "response", "result"].includes(phase);
            pad.textContent = note || "";
            pad.setAttribute("aria-label", note ? "Play " + note : "");
            pad.style.setProperty("--note-colour", assignment?.colour || "");
            pad.classList.toggle("demo-active", phase === "demo" && state.active_pad === index);
        }

        prompts.hidden = !["lesson", "ready", "result"].includes(phase);
        play.textContent = phase === "result" ? "Try again" : "Let's play";
        show.title = state.can_show ? "" : "Join with a matching answer to show your clue.";
        updateActionButtons();
        statusMessage.textContent = {
            lobby: state.learned === state.vocabulary_total ? "You’ve learned every word. Revisit the signs in Vocabulary." :
                state.players < 2 ? "A lesson needs at least two players." :
                !state.can_teach ? "There’s no lesson in which everyone can play." :
                state.can_show ? "Show your clue, start a lesson, or revisit a learned sign." :
                "You’re helping the group. Start a lesson or revisit a learned sign.",
            intro: "The tree is playing the introduction.",
            lesson: state.part_of_lesson ? "Try your pads, watch the demonstration, or start an attempt." :
                "You’ll get pads in the next lesson.",
            demo: "Watch and listen to the demonstration.",
            ready: "Demonstration complete.",
            count_in: state.part_of_lesson ? "Listen to the count-in. Start with the backing track." : "A lesson is in progress. You can play in the next one.",
            response: state.part_of_lesson ? "Your turn." : "A lesson is in progress. You can play in the next one.",
            feedback: "Listen for the result.",
            reward: "You played it! Listen to the song.",
            result: "Listen to the demonstration or try again.",
            showing: "Watch the tree for the clue.",
            reveal: "Watch and listen to the tree for your new word.",
            word_preview: "Watch the tree for the learned sign.",
            calibration: "Palette preview in progress."
        }[phase];
        updateVocabulary();
    }

    async function updateVocabulary() {
        if (!vocabulary.open || !state || vocabularyLoading || vocabularyRevision === state.vocabulary_revision) return;
        vocabularyLoading = true;
        const before = revision;
        const requestedVocabulary = state.vocabulary_revision;
        try {
            const result = await command("vocabulary");
            if (before !== revision || !state || result.result !== "ok") return;
            vocabularyRevision = result.vocabulary_revision;
            words.replaceChildren();
            wordsEmpty.hidden = result.words.length > 0;
            for (const word of result.words) {
                const item = document.createElement("li");
                const swatches = document.createElement("span");
                swatches.className = "word-colours";
                swatches.setAttribute("aria-hidden", "true");
                for (const colour of word.colours) {
                    const swatch = document.createElement("span");
                    swatch.className = "swatch";
                    swatch.style.backgroundColor = colour.display_rgb ?? colour.rgb;
                    swatches.append(swatch);
                }
                const names = [...new Set(word.colours.map(colour => colour.name))].join(" + ");
                const gloss = document.createElement("strong");
                gloss.textContent = word.gloss;
                const label = document.createElement("span");
                label.append(gloss, " (" + names + ")");
                const replay = document.createElement("button");
                replay.type = "button";
                replay.disabled = busy || state.phase !== "lobby";
                replay.addEventListener("click", () => run("word/" + encodeURIComponent(word.id)));
                replay.append(swatches, label);
                item.append(replay);
                words.append(item);
            }
        } finally {
            vocabularyLoading = false;
            if (state && state.vocabulary_revision !== requestedVocabulary)
                updateVocabulary();
        }
    }

    const commandErrors = {
        no_alternative: "There’s no other lesson for this group.",
        wrong_phase: "That action is unavailable right now.",
        waiting_for_players: "A lesson needs at least two joined players.",
        busy: "The tree is busy. Wait until it’s ready.",
        all_learned: "You’ve already learned every word.",
        no_round: "There’s no lesson in which everyone can play.",
        word_not_learned: "This word is unavailable.",
        no_clue: "Join with a matching answer to show your clue.",
        no_intro: "This game has no introduction recording."
    };

    async function run(action, clueAnswer) {
        if (!active || busy) return;
        setBusy(true);
        const before = ++revision;
        notice.hidden = true;
        try {
            const result = await submit(action, clueAnswer);
            if (before !== revision) return;
            if (result.result === "clue_not_found") {
                notice.textContent = "Try another answer or join as a helper.";
                notice.hidden = false;
                answer.focus();
                return;
            }
            if (result.result === "ok" && (action === "join" || action === "join_answer")) {
                if (action === "join_answer") sessionStorage.setItem(answerKey, clueAnswer);
                else sessionStorage.removeItem(answerKey);
                sessionStorage.setItem("animal_talk-rules-seen", "yes");
            }
            if (action === "leave" && result.result === "ok") {
                showState({result: "join_required"});
            } else if (Object.hasOwn(commandErrors, result.result)) {
                const status = await command("status");
                if (before !== revision) return;
                showState(status);
                notice.textContent = commandErrors[result.result];
                notice.hidden = false;
            } else {
                showState(result);
            }
        } finally {
            setBusy(false);
            if (active && !state && before !== revision) connect();
        }
    }

    async function activate() {
        if (busy) return;
        setBusy(true);
        const before = ++revision;
        try {
            const response = await fetch("/source/ANIMAL_TALK", {cache: "no-store"});
            const result = await response.json();
            if (!response.ok || result.result !== "ok") throw new Error("Source switch failed");
        } catch {
            if (before === revision) showState({result: "unavailable"});
            return;
        } finally {
            setBusy(false);
        }
        if (before === revision) connect();
    }

    async function tap(index) {
        if (!active || !state || padGroup.hidden || pads[index].disabled) return;
        const before = revision;
        const result = await submit("tap/" + (index + 1));
        if (result.audio_scheduled === false) console.warn("Animal Talk could not schedule tap audio", result);
        else if (result.tap) console.info("Animal Talk tap", result);
        if (before !== revision) return;
        if (["join_required", "unavailable"].includes(result.result)) showState(result);
        else if (state && actionUnavailable) showState(state);
    }

    joinForm.addEventListener("submit", event => {
        event.preventDefault();
        if (joinInfo?.prompt) run("join_answer", answer.value);
        else run("join");
    });
    helper.addEventListener("click", () => run("join"));
    retry.addEventListener("click", connect);
    replayIntro.addEventListener("click", () => run("intro"));
    start.addEventListener("click", activate);
    demo.addEventListener("click", () => run("demo"));
    play.addEventListener("click", () => run("play"));
    differentLesson.addEventListener("click", () => run("different_lesson"));
    show.addEventListener("click", () => run("show"));
    teach.addEventListener("click", () => run("teach"));
    cancel.addEventListener("click", () => run("cancel"));
    vocabulary.addEventListener("toggle", updateVocabulary);
    leave.addEventListener("click", () => run("leave"));
    for (const [index, pad] of pads.entries()) {
        pad.addEventListener("pointerdown", event => {
            if (event.button === 0) tap(index);
        });
        pad.addEventListener("click", event => {
            if (event.detail === 0) tap(index); // Keyboard and assistive technology activation
        });
    }
    return enabled => {
        if (!enabled) {
            active = false;
            state = null;
            reportRequest = null;
            updatePerformance();
            showAnimal();
            ++revision;
            stopWatching();
            return;
        }

        active = true;
        if (!state) connect();
    };
}

class AnimalTalkPanel extends HTMLElement {
    static observedAttributes = ["active"];

    connectedCallback() {
        this.update();
    }

    disconnectedCallback() {
        this.setRunning?.(false);
    }

    attributeChangedCallback() {
        this.update();
    }

    update() {
        const active = this.isConnected && this.hasAttribute("active");
        if (active && !this.setRunning) {
            this.innerHTML = panelMarkup;
            this.setRunning = mountAnimalTalk(this);
        }
        this.setRunning?.(active);
    }
}

customElements.define("animal-talk-panel", AnimalTalkPanel);

registerSources({
    id: "animal_talk",
    label: "Animal Talk",
    group: "Games",
    accent: "#bbdf9e",
    page: "/animal_talk.html"
});
