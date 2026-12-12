export default `
<section id="animal-talk" aria-label="Animal Talk">
    <p id="status" role="status">Connecting to the tree…</p>
    <details id="rules" open>
        <summary>Rules</summary>
        <ul>
            <li><strong>Show</strong> displays your clue on the tree for everyone.</li>
            <li><strong>Lesson</strong> lets you hear a melody. After the count-in, play it together to learn a word.</li>
            <li><strong>Vocabulary</strong> lets everyone look up and show the signs you’ve learned.</li>
        </ul>
        <p id="group-rules" hidden>
            <span class="group-example" id="group-open" aria-hidden="true"></span> Opens a group
            <span class="group-example" id="group-close" aria-hidden="true"></span> Closes a group
        </p>
        <button id="replay-intro" type="button" hidden>Play introduction again</button>
    </details>
    <button id="start" type="button" hidden>Start Animal Talk</button>
    <button id="retry-connection" type="button" hidden>Reconnect</button>
    <form id="join-form" hidden>
        <div id="answer-field" hidden>
            <label id="join-prompt" for="clue-answer"></label>
            <input id="clue-answer" type="text" autocomplete="off" maxlength="64">
        </div>
        <div class="join-actions">
            <button type="submit">Join</button>
            <button id="join-helper" type="button" hidden>Join as a helper</button>
        </div>
    </form>
    <div id="actions" hidden>
        <button id="show">Show</button>
        <button id="teach">Lesson</button>
    </div>
    <p id="notice" role="status" hidden></p>
    <div id="prompts" hidden>
        <button id="demo">Play demonstration</button>
        <button id="play">Let's play</button>
        <button id="different-lesson">Different lesson</button>
        <button id="cancel">End lesson</button>
    </div>
    <section id="performance-feedback" aria-label="Performance feedback" hidden>
        <p id="performance-summary">
            <span id="performance-group"></span>
            <span id="performance-you"></span>
        </p>
        <div class="performance-scroll" role="region" aria-label="Performance timeline" tabindex="0">
            <div class="performance-track">
                <div class="performance-beats" aria-hidden="true"></div>
                <div class="performance-row performance-expected">
                    <span class="performance-label">Expected</span>
                    <ol class="performance-notes" aria-label="Expected notes"></ol>
                </div>
                <div class="performance-row performance-played">
                    <span class="performance-label">Played</span>
                    <ol class="performance-notes" aria-label="Played notes"></ol>
                </div>
            </div>
        </div>
    </section>
    <div id="pads" aria-label="Your notes" role="group" hidden>
        <button class="note-pad" type="button" hidden></button>
        <button class="note-pad" type="button" hidden></button>
    </div>
    <details id="vocabulary" hidden>
        <summary>Vocabulary</summary>
        <p id="words-empty">You haven’t learned any words yet.</p>
        <ul id="words"></ul>
    </details>
    <button id="leave" hidden>Leave</button>
</section>
`;
