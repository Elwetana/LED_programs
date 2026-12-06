import panelMarkup from "./animal_talk_panel.js";
import { loadStylesheet, registerSources } from "./tree_sources.js";

loadStylesheet("../animal_talk.css", import.meta.url);

function mountAnimalTalk(panel) {
    const statusMessage = panel.querySelector("#status");
    const join = panel.querySelector("#join");
    const start = panel.querySelector("#start");
    const pad = panel.querySelector("#pad");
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
    let busy = false;
    let refreshing = false;
    let revision = 0;
    let reportedRound = "0";
    let reporting = false;
    let vocabularyRevision = null;
    let vocabularyLoading = false;

    async function command(action) {
        try {
            const response = await fetch("/animal_talk/" + action, {
                method: "POST",
                headers: {"Content-Type": "application/octet-stream"},
                body: session
            });
            return await response.json();
        } catch {
            return {result: "unavailable"};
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
            join.hidden = false;
            start.hidden = !standalone || result.result !== "unavailable";
            pad.hidden = leave.hidden = prompts.hidden = actions.hidden = vocabulary.hidden = true;
            vocabulary.open = false;
            vocabularyRevision = null;
            words.replaceChildren();
            statusMessage.textContent = {
                full: "All six player slots are taken.",
                audio_unavailable: "The tree could not load Animal Talk’s configuration or audio.",
                unavailable: "Animal Talk is offline or inactive.",
                join_required: "Your session ended. Join to play again."
            }[result.result] || "The tree could not join this session.";
            return;
        }

        state = result;
        logRound(state);
        const phase = state.phase;
        join.hidden = start.hidden = true;
        leave.hidden = actions.hidden = vocabulary.hidden = false;
        pad.hidden = !state.part_of_lesson;
        // Count-in taps still reach the controller as the first beat starts.
        pad.disabled = pad.hidden || phase === "demo" || phase === "failure";
        pad.textContent = state.note;
        pad.setAttribute("aria-label", "Play " + state.note);
        pad.style.setProperty("--note-colour", state.colour);

        const showPrompts = state.leader && ["lesson", "ready", "result"].includes(phase);
        prompts.hidden = !showPrompts;
        demo.textContent = phase === "lesson" ? "Play demonstration" : "Show again";
        play.textContent = phase === "result" ? "Try again" : "Let's play";
        play.hidden = phase === "lesson";
        show.disabled = phase !== "lobby";
        teach.disabled = phase !== "lobby" || !state.can_teach || state.learned === state.vocabulary_total;
        for (const button of words.querySelectorAll("button")) button.disabled = phase !== "lobby";
        statusMessage.textContent = {
            lobby: state.learned === state.vocabulary_total ? "You’ve learned every word. Show the clue or revisit a learned sign." :
                state.players < 2 ? "You can show the clue or a learned sign. Teach needs at least two players." :
                !state.can_teach ? "There’s no lesson configured for this group size." :
                "Show the clue, Teach a word, or revisit a learned sign in Vocabulary.",
            lesson: state.leader ? "Try your note, then play the demonstration." : "Try your note while the leader gets ready.",
            demo: "Watch and listen to the demonstration.",
            ready: "Demonstration complete.",
            count_in: state.part_of_lesson ? "Listen for four ticks. Start with the backing track." : "A lesson is in progress. You can play in the next one.",
            response: state.part_of_lesson ? "Your turn." : "A lesson is in progress. You can play in the next one.",
            failure: "Some notes were missed.",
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
        no_round: "There’s no lesson configured for this group size.",
        word_not_learned: "This word is unavailable."
    };

    async function run(action) {
        if (!active || busy) return;
        busy = true;
        const before = ++revision;
        notice.hidden = true;
        try {
            const result = await command(action);
            if (before !== revision) return;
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
            if (active && !state && before !== revision) run("join");
        }
    }

    async function activate() {
        if (busy) return;
        busy = true;
        ++revision;
        try {
            const response = await fetch("/source/ANIMAL_TALK", {cache: "no-store"});
            if (!response.ok) throw new Error("Source switch failed");
            showState(await command("start"));
        } catch {
            showState({result: "unavailable"});
        } finally {
            busy = false;
        }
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

    async function tap() {
        if (!active || !state || busy || pad.hidden || pad.disabled) return;
        const before = revision;
        const result = await command("tap");
        if (result.tap) console.info("Animal Talk tap", result);
        if (before === revision && result.result === "join_required") showState(result);
    }

    join.addEventListener("click", () => run("join"));
    start.addEventListener("click", activate);
    demo.addEventListener("click", () => run("demo"));
    play.addEventListener("click", () => run("play"));
    show.addEventListener("click", () => run("show"));
    teach.addEventListener("click", () => run("teach"));
    cancel.addEventListener("click", () => run("cancel"));
    vocabulary.addEventListener("toggle", updateVocabulary);
    leave.addEventListener("click", () => run("leave"));
    pad.addEventListener("pointerdown", event => {
        if (event.button === 0) tap();
    });
    pad.addEventListener("click", event => {
        if (event.detail === 0) tap(); // Keyboard and assistive technology activation
    });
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
        if (!state) run("join");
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
