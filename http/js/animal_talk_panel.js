export default `
<section id="animal-talk" aria-label="Animal Talk">
    <p id="status" role="status">Connecting to the tree…</p>
    <button id="join" hidden>Join</button>
    <button id="start" hidden>Start Animal Talk</button>
    <div id="actions" hidden>
        <button id="show">Show</button>
        <button id="teach">Teach</button>
    </div>
    <p id="notice" role="status" hidden></p>
    <div id="prompts" hidden>
        <button id="demo">Play demonstration</button>
        <button id="play" hidden>Let's play</button>
        <button id="cancel">End lesson</button>
    </div>
    <button id="pad" hidden></button>
    <details id="vocabulary" hidden>
        <summary>Vocabulary</summary>
        <p id="words-empty">You haven’t learned any words yet.</p>
        <ul id="words"></ul>
    </details>
    <button id="leave" hidden>Leave</button>
</section>
`;
