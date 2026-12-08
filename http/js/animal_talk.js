import panelMarkup from "./animal_talk_panel.js";
import { loadStylesheet, registerSources } from "./tree_sources.js";

loadStylesheet("../animal_talk.css", import.meta.url);

function mountAnimalTalk(panel) {
    const statusMessage = panel.querySelector("#status");
    const joinForm = panel.querySelector("#join-form");
    const prompt = panel.querySelector("#join-prompt");
    const answerField = panel.querySelector("#answer-field");
    const answer = panel.querySelector("#clue-answer");
    const helper = panel.querySelector("#join-helper");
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
    const actions = panel.querySelector("#actions");
    const show = panel.querySelector("#show");
    const teach = panel.querySelector("#teach");
    const cancel = panel.querySelector("#cancel");
    const notice = panel.querySelector("#notice");
    const vocabulary = panel.querySelector("#vocabulary");
    const words = panel.querySelector("#words");
    const wordsEmpty = panel.querySelector("#words-empty");
    let session = sessionStorage.getItem("animal_talk-player");
    if (!session) {
        const bytes = crypto.getRandomValues(new Uint8Array(16));
        session = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
        sessionStorage.setItem("animal_talk-player", session);
    }
    const standalone = panel.hasAttribute("standalone");
    let active = false;
    let refreshTimer;
    let state = null;
    let joinInfo = null;
    let busy = false;
    let refreshing = false;
    let revision = 0;
    let reportedRound = "0";
    let reporting = false;
    let vocabularyRevision = null;
    let vocabularyLoading = false;

    async function command(action, clueAnswer) {
        try {
            const personal = action === "join_answer";
            const response = await fetch("/animal_talk/" + action, {
                method: "POST",
                headers: {"Content-Type": personal ? "application/json" : "application/octet-stream"},
                body: personal ? JSON.stringify({session, answer: clueAnswer}) : action === "join_info" ? "" : session
            });
            return await response.json();
        } catch {
            return {result: "unavailable"};
        }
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
        busy = true;
        const before = ++revision;
        try {
            const [info, status] = await Promise.all([command("join_info"), command("status")]);
            if (before !== revision) return;
            showJoinInfo(info);
            showState(info.result === "ok" ? status : info);
        } finally {
            busy = false;
            if (active && !state && before !== revision) connect();
        }
    }

    async function logRound(status) {
        const {round_id: roundId, phase} = status;
        if (!roundId || roundId === "0" || roundId === reportedRound || reporting ||
            phase === "count_in" || phase === "response") return;

        reporting = true;
        try {
            const report = await command("report");
            if (report.round_id === roundId && ["complete", "cancelled"].includes(report.result)) {
                reportedRound = roundId;
                console.info("Animal Talk round", report);
            }
        } finally {
            reporting = false;
        }
    }


    function showState(result) {
        if (result.result !== "ok") {
            state = null;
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

        state = result;
        logRound(state);
        const phase = state.phase;
        joinForm.hidden = start.hidden = retry.hidden = true;
        replayIntro.hidden = !state.has_intro;
        replayIntro.disabled = phase !== "lobby";
        leave.hidden = actions.hidden = vocabulary.hidden = false;
        padGroup.hidden = !state.part_of_lesson;
        for (const [index, pad] of pads.entries()) {
            const assignment = state.pads?.[index];
            const note = assignment?.note;
            pad.hidden = !note;
            // Count-in taps still reach the controller as the first beat starts.
            pad.disabled = pad.hidden || !["lesson", "ready", "count_in", "response", "result"].includes(phase);
            pad.textContent = note || "";
            pad.setAttribute("aria-label", note ? "Play " + note : "");
            pad.style.setProperty("--note-colour", assignment?.colour || "");
            pad.classList.toggle("demo-active", phase === "demo" && state.active_pad === index);
        }

        const showPrompts = state.leader && ["lesson", "ready", "result"].includes(phase);
        prompts.hidden = !showPrompts;
        demo.textContent = phase === "lesson" ? "Play demonstration" : "Show again";
        play.textContent = phase === "result" ? "Try again" : "Let's play";
        play.hidden = phase === "lesson";
        show.disabled = phase !== "lobby" || !state.can_show;
        show.title = state.can_show ? "" : "Join with a matching answer to show your clue.";
        teach.disabled = phase !== "lobby" || !state.can_teach || state.learned === state.vocabulary_total;
        for (const button of words.querySelectorAll("button")) button.disabled = phase !== "lobby";
        statusMessage.textContent = {
            lobby: state.learned === state.vocabulary_total ? "You’ve learned every word. Revisit the signs in Vocabulary." :
                state.players < 2 ? "Teach needs at least two players." :
                !state.can_teach ? "There’s no lesson in which everyone can play." :
                state.can_show ? "Show your clue, Teach a word, or revisit a learned sign." :
                "You’re helping the group. Teach a word or revisit a learned sign.",
            intro: "The tree is playing the introduction.",
            lesson: !state.part_of_lesson ? "You can play in the next lesson." :
                state.leader ? "Try your pads, then play the demonstration." : "Try your pads while the leader gets ready.",
            demo: "Watch and listen to the demonstration.",
            ready: "Demonstration complete.",
            count_in: state.part_of_lesson ? "Listen for four ticks. Start with the backing track." : "A lesson is in progress. You can play in the next one.",
            response: state.part_of_lesson ? "Your turn." : "A lesson is in progress. You can play in the next one.",
            feedback: "Listen for the result.",
            reward: "You played it! Listen to the song.",
            result: "Some notes were missed. You can hear the demonstration or try again.",
            showing: "Watch the tree for the clue.",
            reveal: "You learned a new word. Watch and listen to the tree.",
            word_preview: "Watch the tree for the learned sign.",
            calibration: "Palette preview in progress."
        }[phase];
        updateVocabulary();
    }

    async function updateVocabulary() {
        if (!vocabulary.open || !state || vocabularyLoading || vocabularyRevision === state.vocabulary_revision) return;
        vocabularyLoading = true;
        const before = revision;
        try {
            const result = await command("vocabulary");
            if (before !== revision || !state || result.result !== "ok") return;
            vocabularyRevision = result.vocabulary_revision;
            words.replaceChildren();
            wordsEmpty.hidden = result.words.length > 0;
            for (const word of result.words) {
                const item = document.createElement("li");
                const solid = word.colours[0].rgb === word.colours[1].rgb;
                for (const colour of solid ? word.colours.slice(0, 1) : word.colours) {
                    const swatch = document.createElement("span");
                    swatch.className = "swatch";
                    swatch.style.backgroundColor = colour.rgb;
                    swatch.setAttribute("aria-hidden", "true");
                    item.append(swatch);
                }
                const names = solid ? word.colours[0].name : word.colours.map(colour => colour.name).join(" + ");
                const gloss = document.createElement("strong");
                gloss.textContent = word.gloss;
                const replay = document.createElement("button");
                replay.type = "button";
                replay.textContent = "Show on tree";
                replay.setAttribute("aria-label", "Show " + word.gloss + " on the tree");
                replay.disabled = state.phase !== "lobby";
                replay.addEventListener("click", () => run("word/" + encodeURIComponent(word.id)));
                item.append(gloss, " (" + names + ")", replay);
                words.append(item);
            }
        } finally {
            vocabularyLoading = false;
        }
    }

    const commandErrors = {
        wrong_phase: "That action is unavailable right now.",
        waiting_for_players: "Teach needs at least two joined players.",
        leader_only: "The lesson leader controls the demonstration and response.",
        busy: "The tree is busy. Wait until it’s ready.",
        all_learned: "You’ve already learned every word.",
        no_round: "There’s no lesson in which everyone can play.",
        word_not_learned: "This word is unavailable.",
        no_clue: "Join with a matching answer to show your clue.",
        no_intro: "This game has no introduction recording."
    };

    async function run(action, clueAnswer) {
        if (!active || busy) return;
        busy = true;
        const before = ++revision;
        notice.hidden = true;
        try {
            const result = await command(action, clueAnswer);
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
            busy = false;
            if (active && !state && before !== revision) connect();
        }
    }

    async function activate() {
        if (busy) return;
        busy = true;
        const before = ++revision;
        try {
            const response = await fetch("/source/ANIMAL_TALK", {cache: "no-store"});
            const result = await response.json();
            if (!response.ok || result.result !== "ok") throw new Error("Source switch failed");
        } catch {
            if (before === revision) showState({result: "unavailable"});
            return;
        } finally {
            busy = false;
        }
        if (before === revision) connect();
    }

    async function refresh() {
        if (!active || busy || refreshing || !state) return;
        refreshing = true;
        const before = revision;
        try {
            const result = await command("status");
            if (before === revision) showState(result);
        } finally {
            refreshing = false;
        }
    }

    async function tap(index) {
        if (!active || !state || busy || padGroup.hidden || pads[index].disabled) return;
        const before = revision;
        const result = await command("tap/" + (index + 1));
        if (result.tap) console.info("Animal Talk tap", result);
        if (before === revision && result.result === "join_required") showState(result);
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
            ++revision;
            clearInterval(refreshTimer);
            refreshTimer = undefined;
            return;
        }

        active = true;
        if (refreshTimer === undefined) refreshTimer = setInterval(refresh, 200);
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
    createScreen() {
        const panel = document.createElement("animal-talk-panel");
        return {element: panel, setActive: active => panel.toggleAttribute("active", active)};
    }
});
