const NOTE_WIDTH = 36;
const MIN_NOTE_WIDTH = 20;
const NOTE_GAP = 3;
const EDGE_SPACE = 4;

export function createPerformanceFeedback(section) {
    const scroll = section.querySelector(".performance-scroll");
    const track = section.querySelector(".performance-track");
    const expected = track.querySelector(".performance-expected .performance-notes");
    const played = track.querySelector(".performance-played .performance-notes");
    track.style.setProperty("--performance-default-width", NOTE_WIDTH + "px");
    let currentReport;
    let currentPlayer;
    let laidOutWidth;
    let drag;

    scroll.addEventListener("pointerdown", event => {
        // Touchscreens already pan overflow containers and keep native momentum.
        if (event.pointerType === "touch" || event.button !== 0 || drag || scroll.scrollWidth <= scroll.clientWidth) return;
        drag = {pointer: event.pointerId, x: event.clientX, left: scroll.scrollLeft};
        scroll.setPointerCapture(event.pointerId);
        scroll.classList.add("is-dragging");
    });
    scroll.addEventListener("pointermove", event => {
        if (drag?.pointer === event.pointerId) scroll.scrollLeft = drag.left + drag.x - event.clientX;
    });
    scroll.addEventListener("lostpointercapture", event => {
        if (drag?.pointer !== event.pointerId) return;
        drag = undefined;
        scroll.classList.remove("is-dragging");
    });

    function renderRow(row, events, start, scale) {
        const positions = events.map(event => ({
            event,
            x: EDGE_SPACE + (event.frame - start) * scale,
            width: NOTE_WIDTH
        }));
        const laneTails = [];
        let lastOnset;
        // Pack by onset but render in arrival order, including for equal onsets.
        for (const position of [...positions].sort((a, b) => a.x - b.x)) {
            let lane = laneTails.findIndex(tail => tail.x + MIN_NOTE_WIDTH + NOTE_GAP <= position.x);
            if (lane < 0) lane = laneTails.length;
            const tail = laneTails[lane];
            if (tail) tail.width = Math.min(NOTE_WIDTH, position.x - tail.x - NOTE_GAP);
            position.lane = lane;
            if (lastOnset?.x === position.x) position.tieLanes = lane - lastOnset.lane;
            laneTails[lane] = position;
            lastOnset = position;
        }

        const notes = document.createDocumentFragment();
        for (const {event, x, width, lane, tieLanes} of positions) {
            const note = document.createElement("li");
            note.className = "performance-note";
            note.classList.toggle("is-mine", event.player === currentPlayer);
            note.dataset.frame = event.frame;
            note.dataset.player = event.player;
            note.dataset.lane = lane;
            note.textContent = event.number;
            note.style.setProperty("--performance-x", x + "px");
            note.style.setProperty("--performance-width", width + "px");
            note.style.setProperty("--performance-lane", lane);
            note.style.setProperty("--performance-note-colour", event.colour);
            if (tieLanes) {
                note.classList.add("shared-onset");
                note.style.setProperty("--performance-tie-lanes", tieLanes);
            }
            if (event.player === currentPlayer) note.setAttribute("aria-label", event.number + ", your note");
            notes.append(note);
        }
        row.style.setProperty("--performance-lanes", Math.max(1, laneTails.length));
        row.replaceChildren(notes);
    }

    function layout() {
        if (section.hidden || !currentReport || scroll.clientWidth === laidOutWidth) return;
        laidOutWidth = scroll.clientWidth;
        const timeline = currentReport.timeline;
        let start = 0;
        let end = timeline.phrase_frames;
        for (const events of [timeline.expected, timeline.played]) {
            for (const {frame} of events) {
                start = Math.min(start, frame);
                end = Math.max(end, frame);
            }
        }
        const span = Math.max(1, end - start);
        let shortestStep = Infinity;
        for (let i = 1; i < timeline.expected.length; ++i) {
            const step = timeline.expected[i].frame - timeline.expected[i - 1].frame;
            if (step > 0) shortestStep = Math.min(shortestStep, step);
        }

        const labelWidth = track.querySelector(".performance-label").offsetWidth;
        const margins = NOTE_WIDTH + 2 * EDGE_SPACE;
        // Avoid expanding the whole phrase for a single very short authored interval.
        const step = Math.max(shortestStep, timeline.beat_frames / 8, span / (4 * timeline.expected.length));
        const scale = Math.max((laidOutWidth - labelWidth - margins) / span, (NOTE_WIDTH + NOTE_GAP) / step);
        const beatWidth = timeline.beat_frames * scale;
        const beatStride = Math.max(1, Math.ceil(8 / beatWidth));
        const beatSpacing = beatWidth * beatStride;
        track.style.width = Math.ceil(labelWidth + span * scale + margins) + "px";
        track.style.setProperty("--performance-beat-spacing", beatSpacing + "px");
        track.style.setProperty("--performance-beat-origin", (EDGE_SPACE + (-start * scale) % beatSpacing) + "px");
        renderRow(expected, timeline.expected, start, scale);
        renderRow(played, timeline.played, start, scale);
        scroll.classList.toggle("is-scrollable", scroll.scrollWidth > laidOutWidth);
    }

    new ResizeObserver(layout).observe(scroll);

    return (report, player, visible) => {
        section.hidden = !visible;
        if (currentReport !== report || currentPlayer !== player) {
            currentReport = report;
            currentPlayer = player;
            laidOutWidth = undefined;
            scroll.scrollLeft = 0;
            if (!report) {
                expected.replaceChildren();
                played.replaceChildren();
            } else {
                const ownNotes = report.timeline.expected.filter(note => note.player === player);
                const matched = ownNotes.filter(note => note.matched).length;
                section.querySelector("#performance-group").textContent =
                    "Group: " + report.score.matched + "/" + report.score.expected + " matched";
                section.querySelector("#performance-you").textContent =
                    "You: " + matched + "/" + ownNotes.length + " matched";
            }
        }
        layout();
    };
}
