const START_SECONDS = 30 * 60;

let whiteTime = START_SECONDS;
let blackTime = START_SECONDS;
let activePlayer = null;
let gameStarted = false;
let timerId = null;
let announcementTicks = 0;

const whiteClock = document.querySelector("#white-clock");
const blackClock = document.querySelector("#black-clock");
const whiteTimeElement = document.querySelector("#white-time");
const blackTimeElement = document.querySelector("#black-time");
const whiteActive = document.querySelector("#white-active");
const blackActive = document.querySelector("#black-active");
const statusElement = document.querySelector("#status");
const startButton = document.querySelector("#start-button");
const switchButton = document.querySelector("#switch-button");
const restartButton = document.querySelector("#restart-button");
const soundButton = document.querySelector("#sound-button");
const audioStatusElement = document.querySelector("#audio-status");
const audioErrorElement = document.querySelector("#audio-error");

let audioContext = null;
let masterGain = null;
const speechUtterances = new Set();
const audioBuffers = new Map();
let audioReady = false;
let speechFallback = false;
let announcementGeneration = 0;
let headphonesPluggedIn = false;
let soundEnabled = true;

function useSpeechFallback(message) {
  speechFallback = true;
  audioReady = true;
  audioBuffers.clear();
  const speechAvailable =
    typeof window.speechSynthesis?.speak === "function" &&
    typeof window.SpeechSynthesisUtterance === "function";
  audioErrorElement.textContent = speechAvailable
    ? `${message} Using browser speech through the default audio output.`
    : `${message} This browser does not support voice announcements.`;
  return speechAvailable;
}

function hasHeadphoneName(label) {
  return /airpods|earbuds?|earphones?|headphones?|headset|in-ear/i.test(label);
}

async function detectHeadphones() {
  if (!navigator.mediaDevices?.enumerateDevices) {
    headphonesPluggedIn = false;
  } else {
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      headphonesPluggedIn = devices.some(
        (device) => device.kind === "audiooutput" && hasHeadphoneName(device.label)
      );
    } catch {
      headphonesPluggedIn = false;
    }
  }

  updateAudioStatus();
  return headphonesPluggedIn;
}

function updateAudioStatus() {
  if (headphonesPluggedIn) {
    audioStatusElement.textContent =
      "Earphones detected: White is on the left earphone; Black is on the right.";
  } else {
    audioStatusElement.textContent =
      "Earphones not identified. White is set to the left earphone and Black to the right.";
  }
}

function outputPan(player) {
  return player === "white" ? -1 : 1;
}

async function ensureAudioContext() {
  if (!audioContext) {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) {
      return useSpeechFallback("Stereo audio is unavailable.");
    }
    audioContext = new AudioContext();
    masterGain = audioContext.createGain();
    masterGain.gain.value = soundEnabled ? 1 : 0;
    masterGain.connect(audioContext.destination);
  }

  if (speechFallback) {
    return (
      typeof window.speechSynthesis?.speak === "function" &&
      typeof window.SpeechSynthesisUtterance === "function"
    );
  }

  try {
    if (audioContext.state === "suspended") {
      await audioContext.resume();
    }

    if (!audioReady) {
      const clipNames = [
        "white", "black", "minute", "minutes", "second", "seconds",
        "and", "remaining", "turn", "time-up", "wins", "ran-out", "start-again",
        ...Array.from({ length: 60 }, (_, number) => `number_${number}`)
      ];

      await Promise.all(clipNames.map(async (name) => {
        const response = await fetch(`audio/${name}.wav`);
        if (!response.ok) {
          throw new Error(`Could not load audio/${name}.wav (HTTP ${response.status})`);
        }
        const data = await response.arrayBuffer();
        const buffer = await audioContext.decodeAudioData(data);
        audioBuffers.set(name, buffer);
      }));
      audioReady = true;
    }
    return true;
  } catch (error) {
    return useSpeechFallback(`Could not load stereo audio clips (${error.message}).`);
  }
}

function playBuffer(name, pan) {
  const buffer = audioBuffers.get(name);
  if (!buffer) {
    return 0;
  }

  const source = audioContext.createBufferSource();
  const splitter = audioContext.createChannelSplitter(2);
  const merger = audioContext.createChannelMerger(2);
  const leftGain = audioContext.createGain();
  const rightGain = audioContext.createGain();
  source.buffer = buffer;
  leftGain.gain.value = pan < 0 ? 1 : 0;
  rightGain.gain.value = pan > 0 ? 1 : 0;

  source.connect(splitter);
  splitter.connect(leftGain, 0);
  splitter.connect(leftGain, 1);
  splitter.connect(rightGain, 0);
  splitter.connect(rightGain, 1);
  leftGain.connect(merger, 0, 0);
  rightGain.connect(merger, 0, 1);
  merger.connect(masterGain);
  source.start();
  return buffer.duration;
}

async function announceClips(clips, pan = 0) {
  const generation = ++announcementGeneration;
  if (!gameStarted && !clips.includes("time-up") && !clips.includes("wins") && !clips.includes("ran-out")) {
    return;
  }
  if (!(await ensureAudioContext())) {
    return;
  }
  if (generation !== announcementGeneration) {
    return;
  }

  if (speechFallback) {
    const labels = {
      white: "White",
      black: "Black",
      minute: "minute",
      minutes: "minutes",
      second: "second",
      seconds: "seconds",
      and: "and",
      remaining: "remaining",
      turn: "to move",
      "time-up": "Time is up",
      wins: "wins",
      "ran-out": "ran out of time"
    };
    const text = clips.map((clip) => {
      const number = /^number_(\d+)$/.exec(clip);
      return number ? number[1] : labels[clip] ?? clip;
    }).join(" ");
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.volume = soundEnabled ? 1 : 0;
    speechUtterances.add(utterance);
    utterance.addEventListener("end", () => speechUtterances.delete(utterance));
    utterance.addEventListener("error", () => speechUtterances.delete(utterance));
    window.speechSynthesis.speak(utterance);
    return;
  }

  let delay = 0;
  for (const clip of clips) {
    window.setTimeout(() => {
      if (generation === announcementGeneration) {
        playBuffer(clip, pan);
      }
    }, delay * 1000);
    const buffer = audioBuffers.get(clip);
    delay += buffer ? buffer.duration + 0.06 : 0.15;
  }
}

function announceTurn(player) {
  const name = player === "white" ? "white" : "black";
  const pan = outputPan(player);
  void announceClips([name, "turn"], pan);
}

function announceTime(player, seconds) {
  const name = player === "white" ? "white" : "black";
  const pan = outputPan(player);
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = seconds % 60;
  const clips = [
    name,
    `number_${minutes}`,
    minutes === 1 ? "minute" : "minutes",
    "and",
    `number_${remainingSeconds}`,
    remainingSeconds === 1 ? "second" : "seconds",
    "remaining"
  ];
  void announceClips(clips, pan);
}

function formatTime(seconds) {
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = seconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(remainingSeconds).padStart(2, "0")}`;
}

function spokenTime(seconds) {
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = seconds % 60;
  const minuteWord = minutes === 1 ? "minute" : "minutes";
  const secondWord = remainingSeconds === 1 ? "second" : "seconds";
  return `${minutes} ${minuteWord} and ${remainingSeconds} ${secondWord} remaining`;
}

function updatePlayer(player, seconds) {
  const element = player === "white" ? whiteTimeElement : blackTimeElement;
  element.textContent = formatTime(seconds);
  element.dateTime = `PT${seconds}S`;
  element.setAttribute(
    "aria-label",
    `${player === "white" ? "White" : "Black"}: ${spokenTime(seconds)}`
  );
}

function setActivePlayer(player) {
  activePlayer = player;
  const whiteIsActive = player === "white";

  whiteClock.classList.toggle("active", whiteIsActive);
  blackClock.classList.toggle("active", !whiteIsActive);
  whiteActive.hidden = !whiteIsActive;
  blackActive.hidden = whiteIsActive;
  whiteClock.setAttribute("aria-current", whiteIsActive ? "true" : "false");
  blackClock.setAttribute("aria-current", !whiteIsActive ? "true" : "false");

  const name = player === "white" ? "White" : "Black";
  statusElement.textContent = `${name}'s turn`;
  announceTurn(player);
}

function stopGame(message, winner = null, loser = null) {
  gameStarted = false;
  activePlayer = null;
  announcementGeneration += 1;
  window.clearInterval(timerId);
  timerId = null;
  switchButton.disabled = true;
  startButton.disabled = false;
  startButton.textContent = "Start Game";
  whiteClock.classList.remove("active");
  blackClock.classList.remove("active");
  whiteActive.hidden = true;
  blackActive.hidden = true;
  statusElement.textContent = message;
  if (winner && loser) {
    void announceClips(["time-up"], 0);
    const winnerName = winner === "White" ? "white" : "black";
    const loserName = loser === "White" ? "white" : "black";
    window.setTimeout(() => {
      void announceClips([winnerName, "wins"], outputPan(winnerName));
    }, 700);
    window.setTimeout(() => {
      void announceClips([loserName, "ran-out"], outputPan(loserName));
    }, 1800);
  }
}

function tick() {
  if (!gameStarted) {
    return;
  }

  if (activePlayer === "white") {
    whiteTime = Math.max(0, whiteTime - 1);
    updatePlayer("white", whiteTime);
  } else {
    blackTime = Math.max(0, blackTime - 1);
    updatePlayer("black", blackTime);
  }

  const seconds = activePlayer === "white" ? whiteTime : blackTime;
  if (seconds === 0) {
    const loser = activePlayer === "white" ? "White" : "Black";
    const winner = activePlayer === "white" ? "Black" : "White";
    stopGame(`Time's up! ${winner} wins. ${loser} ran out of time.`, winner, loser);
    return;
  }

  announcementTicks += 1;
  if (announcementTicks === 5) {
    announceTime(activePlayer, seconds);
    announcementTicks = 0;
  }
}

function startGame() {
  if (gameStarted) {
    return;
  }

  if (whiteTime === 0 || blackTime === 0) {
    whiteTime = START_SECONDS;
    blackTime = START_SECONDS;
    updatePlayer("white", whiteTime);
    updatePlayer("black", blackTime);
  }

  gameStarted = true;
  announcementTicks = 0;
  startButton.disabled = true;
  switchButton.disabled = false;
  setActivePlayer("white");
  timerId = window.setInterval(tick, 1000);
}

function restartGame() {
  window.clearInterval(timerId);
  timerId = null;
  gameStarted = false;
  activePlayer = null;
  announcementTicks = 0;
  announcementGeneration += 1;
  whiteTime = START_SECONDS;
  blackTime = START_SECONDS;

  updatePlayer("white", whiteTime);
  updatePlayer("black", blackTime);
  whiteClock.classList.remove("active");
  blackClock.classList.remove("active");
  whiteActive.hidden = true;
  blackActive.hidden = true;
  whiteClock.setAttribute("aria-current", "false");
  blackClock.setAttribute("aria-current", "false");

  startButton.disabled = false;
  startButton.textContent = "Start Game";
  switchButton.disabled = true;
  statusElement.textContent = "Game restarted. Press Start Game";
  void detectHeadphones();
}

function switchPlayer() {
  if (!gameStarted) {
    return;
  }

  setActivePlayer(activePlayer === "white" ? "black" : "white");
  announcementTicks = 0;
}

function toggleSound() {
  soundEnabled = !soundEnabled;
  soundButton.setAttribute("aria-pressed", String(soundEnabled));
  soundButton.textContent = soundEnabled ? "Volume: 100%" : "Volume: 0%";

  if (masterGain && audioContext) {
    masterGain.gain.setTargetAtTime(
      soundEnabled ? 1 : 0,
      audioContext.currentTime,
      0.01
    );
  }
  for (const utterance of speechUtterances) {
    utterance.volume = soundEnabled ? 1 : 0;
  }
}

startButton.addEventListener("click", startGame);
switchButton.addEventListener("click", switchPlayer);
restartButton.addEventListener("click", restartGame);
soundButton.addEventListener("click", toggleSound);
navigator.mediaDevices?.addEventListener?.("devicechange", detectHeadphones);
void detectHeadphones();

window.addEventListener("keydown", (event) => {
  if (event.code !== "Space") {
    return;
  }

  event.preventDefault();
  if (!event.repeat) {
    switchPlayer();
  }
}, { capture: true });

window.addEventListener("keyup", (event) => {
  if (event.code === "Space") {
    event.preventDefault();
  }
}, { capture: true });
