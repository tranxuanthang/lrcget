"""When each word of some lines is sung in a take: somebody singing them alone, into a microphone.

A speech model (wav2vec2, from torchaudio) gives how much each 20 ms sounds like each letter, and
the known letters are placed on that. The take starts at the first line and may stop after any.
Lines in between may be missing, easily if they are optional: one singer can't sing two at once.
Mostly the same as `follow` in MVAA's align.py.

stdin: {"audio": wav, "lines": [{"text", "start": about when, or null, "optional"}]}. stdout: {"lines": [[start, end, how clear, [[start, end] of each word]] or null],
"voice": [[start, end] of each phrase that is sung, whatever it says]}.

With "listen": [[start, end], ...] and "about" (the song's name) in stdin, the words of those phrases are
guessed instead, with Whisper: {"texts": [...]}. The lines only tell the language.

With "each": [{"text", "start", "from", "to"}, ...], in seconds of the audio, every line is placed on its own
between "from" and "to", where it surely is: {"each": [the same as in "lines"]}. For the song's own voice.
"""

import json
import os
import re
import sys
import unicodedata
import wave

import numpy as np

RATE, HOP = 16000, 320       # the speech model's: 20 ms per step
QUIET = -30.0                # dB under the loud singing: nobody sings
HOLD = 0.6                   # seconds a line goes on after its last letter, while the voice does
BREATH, SHORTEST = 0.45, 0.3  # seconds: a shorter silence is inside a phrase, and a shorter phrase is a noise
LATE = 0.03                  # the speech model hears a word this much after it starts


def runs(mask):
    """[(start, end)] of each stretch of True."""
    edges = np.flatnonzero(np.diff(np.concatenate(([0], np.asarray(mask, np.int8), [0]))))
    return list(zip(edges[::2].tolist(), edges[1::2].tolist()))


def spanish(lines):
    words = re.findall(r'\w+', ' '.join(lines).lower())
    count = lambda x: sum(w in x for w in words)
    return count({'que', 'de', 'la', 'el', 'y', 'en', 'los', 'mi', 'es', 'un', 'por', 'se'}) > \
        count({'the', 'you', 'i', 'and', 'to', 'it', 'my', 'in', 'is', 'of', 'that', 'on'})


def _kana():
    out, vowels = {}, 'aiueo'
    for row, cons in (('あいうえお', ''), ('かきくけこ', 'k'), ('がぎぐげご', 'g'), ('さしすせそ', 's'),
                      ('ざじずぜぞ', 'z'), ('たちつてと', 't'), ('だぢづでど', 'd'), ('なにぬねの', 'n'),
                      ('はひふへほ', 'h'), ('ばびぶべぼ', 'b'), ('ぱぴぷぺぽ', 'p'), ('まみむめも', 'm'),
                      ('らりるれろ', 'r'), ('ぁぃぅぇぉ', '')):
        out.update((c, cons + v) for c, v in zip(row, vowels))
    out.update({'し': 'shi', 'じ': 'ji', 'ち': 'chi', 'つ': 'tsu', 'ぢ': 'ji', 'づ': 'zu', 'ふ': 'fu', 'や': 'ya',
                'ゆ': 'yu', 'よ': 'yo', 'わ': 'wa', 'を': 'o', 'ん': 'n', 'ゔ': 'bu'})
    return out


KANA = _kana()
# Korean syllables are 19 first sounds x 21 vowels x 28 last sounds, in this order
FIRST = 'g kk n d tt r m b pp s ss  j jj ch k t p h'.split(' ')
VOWEL = 'a ae ya yae eo e yeo ye o wa wae oe yo u wo we wi yu eu ui i'.split(' ')
LAST = ' k k k n n n t l k m l l l p l m p p t t ng t t k t p t'.split(' ')


def sounds(word):
    """Korean and Japanese (not kanji) as they sound, in a-z."""
    out = ''
    for c in unicodedata.normalize('NFC', word):
        n = ord(c) - 0xAC00
        if 0 <= n < 11172:
            out += FIRST[n // 588] + VOWEL[n % 588 // 28] + LAST[n % 28]
            continue
        c = chr(ord(c) - 0x60) if 'ァ' <= c <= 'ヴ' else c      # katakana
        if c in 'ゃゅょ' and out.endswith('i'):                  # kyo, sho
            out = out[:-1] + ('' if out.endswith(('shi', 'chi', 'ji')) else 'y') + 'auo'['ゃゅょ'.index(c)]
        else:
            out += KANA.get(c, c)
    return out


def spell(word, es):
    """The word in A-Z; Spanish the way an English speaker would write its sound."""
    w = unicodedata.normalize('NFD', sounds(word.lower()).replace('ñ', 'ny'))
    w = ''.join(c for c in w if 'a' <= c <= 'z' or c == "'")
    if es:
        for a, b in (('ch', 'CH'), ('h', ''), ('qu', 'k'), ('ll', 'y'), ('j', 'h'), ('gue', 'Ge'),
                     ('gui', 'Gi'), ('ge', 'he'), ('gi', 'hi'), ('z', 's'), ('ce', 'se'),
                     ('ci', 'si'), ('v', 'b')):
            w = w.replace(a, b)
    return w.upper()


def sung(voice):
    """For each step, whether somebody sings."""
    n = len(voice) // HOP
    loud = 20 * np.log10(np.sqrt((voice[:n * HOP].reshape(n, HOP) ** 2).mean(1)) + 1e-6)
    on = loud > np.percentile(loud, 99) + QUIET
    for value, shortest in ((False, 10), (True, 4)):         # gaps under 0.2 s, then blips under 0.08 s
        for a, b in runs(on == value):
            if b - a < shortest and a > 0 and b < n:
                on[a:b] = not value
    return on


def phrases(voice):
    """[[start, end]] in seconds: what is sung without stopping."""
    out = []
    for a, b in runs(sung(voice)):
        if out and a - out[-1][1] < BREATH * RATE / HOP:
            out[-1][1] = b
        else:
            out.append([a, b])
    return [[a * HOP / RATE, b * HOP / RATE] for a, b in out if (b - a) * HOP / RATE >= SHORTEST]


def listen(voice, spans, lines, about):
    """What each of those phrases says. Only with a model that is already in this computer."""
    folder = os.path.join(os.path.expanduser('~'), '.cache', 'whisper')
    models = [os.path.join(folder, name + '.pt') for name in ('large-v3-turbo', 'large-v3', 'medium', 'small', 'base')]
    model = next((path for path in models if os.path.exists(path)), None)
    if not model:
        raise SystemExit('There is no Whisper model')
    import whisper
    model = whisper.load_model(model)
    language = 'es' if spanish(lines) else None
    if not language:
        mel = whisper.log_mel_spectrogram(whisper.pad_or_trim(voice), model.dims.n_mels).to(model.device)
        chances = model.detect_language(mel)[1]
        language = max(chances, key=chances.get)
    out = []
    for a, b in spans:
        part = voice[max(0, int((a - 0.3) * RATE)):int((b + 0.4) * RATE)]
        part = part / (np.abs(part).max() + 1e-9) * 0.8
        text = model.transcribe(part, language=language, initial_prompt=about,
                                condition_on_previous_text=False)['text'].strip()
        text = re.sub(r'(?<!\.)\.$', '', text)
        out.append(text[:1].upper() + text[1:])
    return out


def follow(sound, labels, lines, es, starts, optional, strict=False):
    """[{word: [first step, last step, [clear]]}] of each line; empty for the ones that aren't in the take.
    `strict`: they are all there, and close to their old times."""
    INSIDE, OTHER = 0.05, 3.0           # what each step of a pause in a line, and of other sounds, costs
    UNSUNG, OPTIONAL = 1.0, 0.1         # what each letter of a line left out costs
    LATE_START, AFTER = 4.0, 0.3        # times that, for the first lines and for those after the take
    FAR, FARTHEST, NEAR = 3.0, 30.0, 1  # what each second away from its old time costs, at most, and how many are free
    if strict:
        UNSUNG, FAR, FARTHEST, NEAR = 50.0, 10.0, 60.0, 0.3
    blank = np.maximum(sound[:, 0], sound[:, labels['|']])
    abc = [k for c, k in labels.items() if len(c) == 1 and c.isalpha()]
    between = np.maximum(blank, sound[:, abc].max(1) - OTHER)
    letters, first = [], []                                  # of each line: how many, and the state of the first
    kind, owner, skip = [-2], [None], [False]                # -2: between lines, -1: between letters, or the letter
    for k, line in enumerate(lines):
        t = [(labels[c], n) for n, w in enumerate(line.split()) for c in spell(w, es) if c in labels]
        for i, (c, n) in enumerate(t):
            if i:
                kind.append(-1), owner.append(None), skip.append(t[i - 1][0] != c)
            kind.append(c), owner.append((k, n)), skip.append(False)
        letters.append(len(t))
        first.append(len(kind) - 2 * len(t) + 1 if t else -1)
        if t:
            kind.append(-2), owner.append(None), skip.append(True)
    out, n = [{} for _ in lines], len(kind)
    if n < 3 or not len(sound):
        return out
    kind = np.array(kind)
    letter, gap, pause = np.where(kind >= 0, kind, 0), kind == -2, kind == -1
    jump = np.zeros(n, bool)
    jump[2:] = skip[1:-1]
    # leaving lines out: from the gap before one to the gap after it, at no time
    kept = [k for k, m in enumerate(letters) if m]
    gaps = np.flatnonzero(gap)
    cost = np.array([letters[k] * (OPTIONAL if optional[k] else UNSUNG) for k in kept], np.float32)
    left_out = np.concatenate(([0], np.cumsum(cost)))
    ends = len(sound) * HOP / RATE
    after = np.array([c * (AFTER if starts[k] is not None and starts[k] > ends else 1) for k, c in zip(kept, cost)])
    after = np.concatenate((np.cumsum(after[::-1])[::-1], [0]))
    enter = np.array([first[k] for k in kept])               # where each line is entered, and when it should be
    due = np.array([np.nan if starts[k] is None else starts[k] for k in kept])
    score = np.full(n, -1e9, np.float32)
    score[gaps] = -LATE_START * left_out
    back = np.zeros((len(sound), n), np.int8)
    came = np.zeros((len(sound), len(gaps)), np.int32)
    for t in range(len(sound)):
        here = sound[t, letter]
        here[gap], here[pause] = between[t], blank[t] - INSIDE
        best = score.copy()
        for step in (1, 2):
            x = np.full(n, -1e9, np.float32)
            x[step:] = score[:-step]
            if step == 2:
                x[~jump] = -1e9
            better = x > best
            best[better], back[t, better] = x[better], step
        far = np.nan_to_num(np.minimum(FARTHEST, FAR * np.maximum(0, np.abs(t * HOP / RATE - due) - NEAR)))
        best[enter] -= np.where(back[t, enter] > 0, far, 0)
        score = best + here
        reach = score[gaps] + left_out
        top = np.maximum.accumulate(reach)
        came[t] = np.maximum.accumulate(np.where(reach >= top, np.arange(len(gaps)), 0))
        score[gaps] = top - left_out
    number = {int(g): i for i, g in enumerate(gaps)}
    j = int(gaps[np.argmax(score[gaps] - after)])
    for t in range(len(sound) - 1, -1, -1):
        if j in number:
            j = int(gaps[came[t, number[j]]])
        if kind[j] >= 0:
            k, w = owner[j]
            f = out[k].setdefault(w, [t, t, []])
            f[0] = t
            f[2].append(float(np.exp(sound[t, kind[j]])))
        j -= int(back[t, j])
    return out


def place(voice, sound, labels, lines, starts, optional, strict=False, es=None):
    on = sung(voice)
    on = np.concatenate((on, np.zeros(max(0, len(sound) - len(on)), bool)))[:len(sound)]
    near = np.convolve(on, np.ones(11), 'same') > 0
    sound = sound.copy()
    sound[~near], sound[~near, 0] = -30.0, 0.0               # no word can be in a silence
    at, breaths, out = HOP / RATE, runs(on), []
    for line, words in zip(lines, follow(sound, labels, lines, spanish(lines) if es is None else es, starts, optional, strict)):
        if not words:
            out.append(None)
            continue
        first, last = words[min(words)][0], words[max(words)][1] + 1
        start = next((a for a, b in breaths if first < a <= first + 5), first)
        breath = next((b for a, b in breaths if a <= last <= b), last)
        end = min(max(breath, last), last + HOLD / at)
        spans, count = [], len(line.split())
        for n in range(count):                               # a word without letters (an emoji) goes with the next
            w = words.get(n) or next((words[m] for m in range(n, count) if m in words), words[max(words)])
            spans.append([max(0, w[0] * at - LATE), (w[1] + 1) * at])
        clear = [c for w in words.values() for c in w[2]]
        out.append([max(0, start * at - LATE), end * at, float(np.mean(clear)), spans])
    there = [x for x in out if x]
    for a, b in zip(there, there[1:]):                       # one singer: a line ends before the next
        a[1] = min(a[1], max(b[0], a[3][-1][0] + at))
        a[3][-1][1] = min(a[3][-1][1], a[1])
    return out


def clean(voice):
    """Without the noise that is always there: a fan, the microphone's hiss."""
    import torch
    window = torch.hann_window(512)
    x = torch.stft(voice, 512, 128, window=window, return_complex=True)
    power = x.abs() ** 2
    smooth = torch.nn.functional.avg_pool1d(power[None], 9, 1, 4)[0]
    noise = torch.quantile(smooth[:, ::max(1, smooth.shape[1] // 4000)], 0.1, dim=1, keepdim=True)
    gain = (1 - 2.0 * noise / (smooth + 1e-12)).clamp(0.03, 1).sqrt()
    return torch.istft(x * gain, 512, 128, window=window, length=len(voice))


def listener():
    """(function that gives how much each step of a voice sounds like each letter, the letters' numbers)."""
    import torch
    import torchaudio
    bundle = torchaudio.pipelines.WAV2VEC2_ASR_BASE_960H
    device = 'cuda' if torch.cuda.is_available() else 'cpu'
    speech, part, around = bundle.get_model().to(device).eval(), RATE * 20, RATE * 2

    def hear(voice):
        parts = []
        with torch.no_grad():
            for a in range(0, len(voice), part):
                s = max(0, a - around)
                y = voice[s:a + part + around]
                if len(y) < 800:
                    break
                p = torch.log_softmax(speech(y[None].to(device))[0][0], -1).cpu()
                parts.append(p[(a - s) // HOP:(a - s) // HOP + part // HOP])
        return torch.cat(parts).numpy() if parts else None

    return hear, {c: k for k, c in enumerate(bundle.get_labels())}


def place_each(audio, given):
    """Every line on its own, in its piece of the song's voice."""
    import torchaudio
    hear, labels = listener()
    rate, out = torchaudio.info(audio).sample_rate, []
    es = spanish([line['text'] for line in given])
    for line in given:
        a, b = max(0.0, line['from']), line['to']
        voice, _ = torchaudio.load(audio, frame_offset=int(a * rate), num_frames=max(1, int((b - a) * rate)))
        voice = torchaudio.functional.resample(voice.mean(0), rate, RATE)
        loud = float(voice.abs().max()) if len(voice) else 0
        sound = hear(voice / loud) if loud > 0.003 else None          # nobody sings there
        found = sound is not None and place((voice / loud).numpy(), sound, labels, [line['text']],
                                            [line['start'] - a], [False], strict=True, es=es)[0]
        out.append([found[0] + a, found[1] + a, found[2], [[x + a, y + a] for x, y in found[3]]] if found else None)
    return out


def main():
    job = json.loads(sys.stdin.buffer.read())
    if 'each' in job:
        return print(json.dumps({'each': place_each(job['audio'], job['each'])}))
    import torch
    import torchaudio
    with wave.open(job['audio']) as f:
        rate, voice = f.getframerate(), np.frombuffer(f.readframes(f.getnframes()), '<i2').astype(np.float32) / 32768
    voice = torchaudio.functional.resample(torch.tensor(voice), rate, RATE)
    if 'listen' in job:
        texts = listen(voice.numpy(), job['listen'], [line['text'] for line in job['lines']], job.get('about'))
        return print(json.dumps({'texts': texts}))
    voice = clean(voice)
    voice = voice / (voice.abs().max() + 1e-9)
    hear, labels = listener()
    sound = hear(voice)
    given = [line if isinstance(line, dict) else {'text': line} for line in job['lines']]
    lines = [None] * len(given)
    if sound is not None:
        lines = place(voice.numpy(), sound, labels, [line['text'] for line in given],
                      [line.get('start') for line in given], [line.get('optional', False) for line in given])
    print(json.dumps({'lines': lines, 'voice': phrases(voice.numpy())}))


if __name__ == '__main__':
    main()
