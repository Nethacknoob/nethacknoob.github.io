#It is a chess timer APP.
#–Make a python program with a GUI.
#–In GUI, show two timers for the white and black  chess players, with 30 min each
#–In GUI, show two buttons, one is “start game”, another is “switch”
#–after “Start game” clicking, the timer for white begin to tick down
#–after “Switch” button clicking, the active timer stops and the other timer begins to tick down, and connect this button with keyboard SPACE button



import os
import queue
import shutil
import subprocess
import sys
import tempfile
import threading
import tkinter as tk


AUDIO_UNAVAILABLE_REASON = None
if sys.platform != "darwin":
    AUDIO_UNAVAILABLE_REASON = "Voice announcements require macOS."
else:
    try:
        from AVFoundation import AVAudioPlayer
        from Foundation import NSObject, NSURL
    except ImportError as error:
        AUDIO_UNAVAILABLE_REASON = f"AVFoundation is unavailable: {error}"
    else:
        SAY_EXECUTABLE = shutil.which("say")
        if SAY_EXECUTABLE is None:
            AUDIO_UNAVAILABLE_REASON = "The macOS 'say' command is unavailable."

AUDIO_AVAILABLE = AUDIO_UNAVAILABLE_REASON is None

# -----------------------
# Timer settings
# -----------------------
START_TIME = 30 * 60  # 30 minutes in seconds

white_time = START_TIME
black_time = START_TIME

active_player = None
game_started = False
timer_job = None
announcement_ticks = 0
announcement_queue = queue.Queue()
announcement_lock = threading.Lock()
app_closing = False
audio_players = {}
audio_paths = {}


# -----------------------
# Display time as MM:SS
# -----------------------
def format_time(seconds):
    minutes = seconds // 60
    secs = seconds % 60
    return f"{minutes:02}:{secs:02}"


def remove_audio_file(path):
    try:
        os.remove(path)
    except FileNotFoundError:
        pass
    except OSError as error:
        print(f"Could not remove temporary audio file {path}: {error}", file=sys.stderr)


if AUDIO_AVAILABLE:
    class AnnouncementDelegate(NSObject):
        def audioPlayerDidFinishPlaying_successfully_(self, player, successfully):
            player_id = id(player)
            path = audio_paths.pop(player_id, None)
            audio_players.pop(player_id, None)
            if path is not None:
                remove_audio_file(path)
            if not successfully:
                report_audio_error("Audio announcement playback did not finish successfully.")

    announcement_delegate = AnnouncementDelegate.alloc().init()
else:
    announcement_delegate = None


def report_audio_error(message):
    print(message, file=sys.stderr)
    audio_status_label.config(text=message)


def render_announcement(player, seconds):
    minutes, remaining_seconds = divmod(seconds, 60)
    minute_word = "minute" if minutes == 1 else "minutes"
    second_word = "second" if remaining_seconds == 1 else "seconds"
    text = (
        f"{player.capitalize()}, {minutes} {minute_word} and "
        f"{remaining_seconds} {second_word} remaining."
    )
    audio_path = None
    try:
        with tempfile.NamedTemporaryFile(suffix=".aiff", delete=False) as audio_file:
            audio_path = audio_file.name
        subprocess.run(
            [SAY_EXECUTABLE, "-o", audio_path, text],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
            text=True,
        )
    except (OSError, subprocess.CalledProcessError) as error:
        if audio_path is not None:
            remove_audio_file(audio_path)
        details = getattr(error, "stderr", None)
        message = f"Could not create voice announcement: {details.strip() if details else error}"
        with announcement_lock:
            if not app_closing:
                announcement_queue.put((player, None, message))
        return

    with announcement_lock:
        if app_closing:
            remove_audio_file(audio_path)
        else:
            announcement_queue.put((player, audio_path, None))


def announce_time(player, seconds):
    threading.Thread(
        target=render_announcement,
        args=(player, seconds),
        daemon=True,
    ).start()


def process_announcement_queue():
    while True:
        try:
            player, audio_path, error = announcement_queue.get_nowait()
        except queue.Empty:
            break

        if error is not None:
            report_audio_error(error)
            continue

        if not game_started or active_player != player:
            remove_audio_file(audio_path)
            continue

        audio_player, playback_error = AVAudioPlayer.alloc().initWithContentsOfURL_error_(
            NSURL.fileURLWithPath_(audio_path),
            None,
        )
        if audio_player is None:
            remove_audio_file(audio_path)
            report_audio_error(f"Could not load voice announcement: {playback_error}")
            continue

        audio_player.setPan_(-1.0 if player == "white" else 1.0)
        audio_player.setDelegate_(announcement_delegate)
        audio_paths[id(audio_player)] = audio_path
        audio_players[id(audio_player)] = audio_player
        if not audio_player.prepareToPlay() or not audio_player.play():
            audio_paths.pop(id(audio_player), None)
            audio_players.pop(id(audio_player), None)
            remove_audio_file(audio_path)
            report_audio_error("Could not play the voice announcement.")

    if not app_closing:
        root.after(100, process_announcement_queue)


# -----------------------
# Update timer
# -----------------------
def update_timer():
    global white_time, black_time, timer_job, announcement_ticks

    if not game_started:
        return

    if active_player == "white":
        if white_time > 0:
            white_time -= 1
            white_timer.config(text=format_time(white_time))
            active_time = white_time
        else:
            white_timer.config(text="00:00")
            stop_game()
            return

    elif active_player == "black":
        if black_time > 0:
            black_time -= 1
            black_timer.config(text=format_time(black_time))
            active_time = black_time
        else:
            black_timer.config(text="00:00")
            stop_game()
            return

    announcement_ticks += 1
    if announcement_ticks == 5:
        if AUDIO_AVAILABLE:
            announce_time(active_player, active_time)
        announcement_ticks = 0

    timer_job = root.after(1000, update_timer)


# -----------------------
# Start game
# -----------------------
def start_game():
    global game_started, active_player, announcement_ticks, timer_job

    if game_started:
        return

    game_started = True
    active_player = "white"
    announcement_ticks = 0

    status_label.config(text="White's turn")

    start_button.config(state="disabled")
    switch_button.config(state="normal")

    timer_job = root.after(1000, update_timer)


# -----------------------
# Switch clocks
# -----------------------
def switch_player(event=None):
    global active_player

    if not game_started:
        return

    if active_player == "white":
        active_player = "black"
        status_label.config(text="Black's turn")

    elif active_player == "black":
        active_player = "white"
        status_label.config(text="White's turn")


# -----------------------
# Stop game
# -----------------------
def stop_game():
    global game_started, active_player

    game_started = False
    active_player = None

    status_label.config(text="Time's up!")
    switch_button.config(state="disabled")


# -----------------------
# GUI
# -----------------------
root = tk.Tk()
root.title("Chess Timer")
root.geometry("600x400")

# Title
title_label = tk.Label(
    root,
    text="Chess Timer",
    font=("Arial", 28, "bold")
)
title_label.pack(pady=20)


# Timer area
timer_frame = tk.Frame(root)
timer_frame.pack(pady=20)


# White
white_frame = tk.Frame(timer_frame)
white_frame.grid(row=0, column=0, padx=50)

white_name = tk.Label(
    white_frame,
    text="WHITE",
    font=("Arial", 18, "bold")
)
white_name.pack()

white_timer = tk.Label(
    white_frame,
    text="30:00",
    font=("Arial", 45)
)
white_timer.pack()


# Black
black_frame = tk.Frame(timer_frame)
black_frame.grid(row=0, column=1, padx=50)

black_name = tk.Label(
    black_frame,
    text="BLACK",
    font=("Arial", 18, "bold")
)
black_name.pack()

black_timer = tk.Label(
    black_frame,
    text="30:00",
    font=("Arial", 45)
)
black_timer.pack()


# Status
status_label = tk.Label(
    root,
    text="Press Start Game",
    font=("Arial", 16)
)
status_label.pack(pady=10)


# Buttons
button_frame = tk.Frame(root)
button_frame.pack(pady=20)

start_button = tk.Button(
    button_frame,
    text="Start Game",
    font=("Arial", 16),
    width=12,
    command=start_game
)
start_button.grid(row=0, column=0, padx=10)

switch_button = tk.Button(
    button_frame,
    text="Switch",
    font=("Arial", 16),
    width=12,
    command=switch_player,
    state="disabled"
)
switch_button.grid(row=0, column=1, padx=10)

audio_status_text = (
    "Voice announcements: White left, Black right (every 5 seconds)"
    if AUDIO_AVAILABLE
    else f"Voice announcements unavailable: {AUDIO_UNAVAILABLE_REASON}"
)
audio_status_label = tk.Label(root, text=audio_status_text, font=("Arial", 10))
audio_status_label.pack(pady=5)


# -----------------------
# Keyboard controls
# -----------------------

# Spacebar switches clocks
root.bind("<space>", switch_player)


def close_app():
    global app_closing

    with announcement_lock:
        app_closing = True
        while True:
            try:
                _, audio_path, _ = announcement_queue.get_nowait()
            except queue.Empty:
                break
            if audio_path is not None:
                remove_audio_file(audio_path)

    for audio_player in tuple(audio_players.values()):
        audio_player.stop()
    for audio_path in tuple(audio_paths.values()):
        remove_audio_file(audio_path)
    root.destroy()


root.protocol("WM_DELETE_WINDOW", close_app)
if AUDIO_AVAILABLE:
    root.after(100, process_announcement_queue)


# Start GUI
root.mainloop()