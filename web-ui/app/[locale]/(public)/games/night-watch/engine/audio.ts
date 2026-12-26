// 全部即時合成：音效＋三段配樂（白天、守夜、首領），沒有音檔。
// 不用 @/libs/audio 的發聲部分：配樂需要排程、混響與混音；靜音設定仍與全站共用。
import { isAudioMuted, setAudioMuted } from "@/libs/audio";

type Mode = "none" | "day" | "night" | "boss";
const VOLUME = 0.8;
let ready = false;
let ac!: AudioContext;
let master!: GainNode;
let music!: GainNode;
let sfxBus!: GainNode;
let verb!: ConvolverNode;
let nbuf!: AudioBuffer;
let timer: ReturnType<typeof setInterval> | undefined;
let mode: Mode = "none";
let step = 0;
let next = 0;
const hz = (m: number) => 440 * 2 ** ((m - 69) / 12);

/** 要在使用者按下按鈕時呼叫，否則瀏覽器不准出聲 */
export function initAudio() {
    if (ready) {
        void ac.resume();
        return;
    }
    ac = new AudioContext();
    const comp = ac.createDynamicsCompressor();
    comp.connect(ac.destination);
    master = ac.createGain();
    master.gain.value = isAudioMuted() ? 0 : VOLUME;
    master.connect(comp);
    music = ac.createGain();
    music.gain.value = 0.42;
    music.connect(master);
    sfxBus = ac.createGain();
    sfxBus.gain.value = 0.8;
    sfxBus.connect(master);
    nbuf = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
    const d = nbuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const ir = ac.createBuffer(2, ac.sampleRate * 1.8, ac.sampleRate);
    for (let c = 0; c < 2; c++) {
        const q = ir.getChannelData(c);
        for (let i = 0; i < q.length; i++) q[i] = (Math.random() * 2 - 1) * (1 - i / q.length) ** 3;
    }
    verb = ac.createConvolver();
    verb.buffer = ir;
    const vg = ac.createGain();
    vg.gain.value = 0.35;
    verb.connect(vg);
    vg.connect(master);
    timer = setInterval(sched, 60);
    ready = true;
}
export function closeAudio() {
    if (!ready) return;
    clearInterval(timer);
    void ac.close();
    ready = false;
    mode = "none";
}
export function toggleMute(): boolean {
    const muted = !isAudioMuted();
    setAudioMuted(muted);
    if (ready) master.gain.value = muted ? 0 : VOLUME;
    return muted;
}
export function suspendAudio(on: boolean) {
    if (ready) void (on ? ac.suspend() : ac.resume());
}
function env(g: GainNode, t: number, a: number, peak: number, d: number) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
}
function tone(bus: GainNode, type: OscillatorType, f: number, t: number, a: number, d: number, v: number, f2?: number, cut?: number, wet?: boolean) {
    const o = ac.createOscillator(),
        g = ac.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f, t);
    if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + a + d);
    env(g, t, a, v, d);
    let n: AudioNode = o;
    if (cut) {
        const l = ac.createBiquadFilter();
        l.type = "lowpass";
        l.frequency.setValueAtTime(cut, t);
        l.frequency.exponentialRampToValueAtTime(Math.max(120, cut * 0.25), t + a + d);
        o.connect(l);
        n = l;
    }
    n.connect(g);
    g.connect(bus);
    if (wet) g.connect(verb);
    o.start(t);
    o.stop(t + a + d + 0.05);
}
function noise(bus: GainNode, type: BiquadFilterType, f: number, q: number, t: number, a: number, d: number, v: number, f2?: number, wet?: boolean) {
    const s = ac.createBufferSource(),
        l = ac.createBiquadFilter(),
        g = ac.createGain();
    s.buffer = nbuf;
    s.loop = true;
    l.type = type;
    l.Q.value = q;
    l.frequency.setValueAtTime(f, t);
    if (f2) l.frequency.exponentialRampToValueAtTime(f2, t + a + d);
    env(g, t, a, v, d);
    s.connect(l);
    l.connect(g);
    g.connect(bus);
    if (wet) g.connect(verb);
    s.start(t, Math.random());
    s.stop(t + a + d + 0.05);
}
const SFX = {
    swing: (t: number) => noise(sfxBus, "bandpass", 700, 1.2, t, 0.03, 0.16, 0.4, 2200),
    hit: (t: number) => {
        noise(sfxBus, "lowpass", 1800, 1, t, 0.002, 0.12, 0.7, 300);
        tone(sfxBus, "triangle", 190, t, 0.002, 0.13, 0.6, 60);
    },
    crit: (t: number) => {
        SFX.hit(t);
        tone(sfxBus, "square", 1250, t, 0.002, 0.09, 0.12, 1900);
    },
    shot: (t: number) => {
        noise(sfxBus, "lowpass", 5200, 0.7, t, 0.001, 0.32, 1.0, 180, true);
        tone(sfxBus, "sawtooth", 170, t, 0.001, 0.16, 0.6, 40);
    },
    dry: (t: number) => tone(sfxBus, "square", 900, t, 0.001, 0.03, 0.12, 500),
    reload: (t: number) => {
        [0, 0.12, 0.5].forEach(d => noise(sfxBus, "bandpass", 2600, 5, t + d, 0.002, 0.05, 0.5));
    },
    wood: (t: number) => {
        noise(sfxBus, "bandpass", 420, 1.6, t, 0.002, 0.14, 0.75, 180);
        tone(sfxBus, "triangle", 130, t, 0.002, 0.1, 0.35, 70);
    },
    crack: (t: number) => {
        for (let i = 0; i < 5; i++)
            noise(sfxBus, "bandpass", 500 + Math.random() * 900, 2, t + i * 0.05 * Math.random() * 2, 0.002, 0.13, 0.6, 180);
        tone(sfxBus, "triangle", 95, t, 0.002, 0.35, 0.6, 35);
    },
    hammer: (t: number) => {
        tone(sfxBus, "square", 620 + Math.random() * 90, t, 0.001, 0.05, 0.12, 330);
        noise(sfxBus, "bandpass", 1500, 3, t, 0.001, 0.05, 0.4);
    },
    hurt: (t: number) => {
        tone(sfxBus, "sawtooth", 230, t, 0.004, 0.2, 0.35, 90, 1400);
        noise(sfxBus, "lowpass", 900, 1, t, 0.002, 0.12, 0.6);
    },
    roll: (t: number) => noise(sfxBus, "lowpass", 500, 1, t, 0.05, 0.25, 0.5, 1100),
    pick: (t: number) => {
        tone(sfxBus, "triangle", 880, t, 0.002, 0.08, 0.2);
        tone(sfxBus, "triangle", 1318, t + 0.05, 0.002, 0.12, 0.2);
    },
    build: (t: number) => {
        [0, 4, 7, 12].forEach((n, i) => tone(sfxBus, "triangle", hz(62 + n), t + i * 0.07, 0.003, 0.25, 0.28, 0, 0, true));
        SFX.crack(t);
    },
    boom: (t: number) => {
        noise(sfxBus, "lowpass", 1600, 0.8, t, 0.003, 0.7, 1.1, 90, true);
        tone(sfxBus, "sine", 120, t, 0.003, 0.5, 0.9, 32);
    },
    bolt: (t: number) => {
        tone(sfxBus, "triangle", 330, t, 0.002, 0.09, 0.3, 110);
        noise(sfxBus, "bandpass", 1900, 2, t, 0.002, 0.09, 0.28, 700);
    },
    howl: (t: number) => {
        [0, 0.35].forEach((d, i) => {
            tone(sfxBus, "sawtooth", 300 + i * 40, t + d, 0.35, 1.1, 0.12, 480, 1100, true);
        });
    },
    horn: (t: number) => {
        [50, 57].forEach(n => tone(sfxBus, "sawtooth", hz(n), t, 0.18, 1.7, 0.26, hz(n) * 0.985, 900, true));
    },
    roar: (t: number) => {
        tone(sfxBus, "sawtooth", 95, t, 0.08, 1.3, 0.7, 42, 900, true);
        noise(sfxBus, "bandpass", 420, 1, t, 0.1, 1.2, 0.8, 140, true);
    },
    slam: (t: number) => {
        SFX.boom(t);
        noise(sfxBus, "lowpass", 300, 1, t, 0.002, 0.5, 0.9, 60);
    },
    dawn: (t: number) => [62, 66, 69, 74, 78].forEach((n, i) => tone(sfxBus, "triangle", hz(n), t + i * 0.13, 0.01, 1.1, 0.2, 0, 0, true)),
    die: (t: number) => {
        noise(sfxBus, "bandpass", 700, 1, t, 0.003, 0.25, 0.45, 160);
        tone(sfxBus, "sawtooth", 210, t, 0.004, 0.28, 0.2, 55, 900);
    },
    lose: (t: number) => [62, 58, 55, 50].forEach((n, i) => tone(sfxBus, "sawtooth", hz(n - 12), t + i * 0.35, 0.03, 0.9, 0.25, 0, 800, true)),
    beep: (t: number) => tone(sfxBus, "triangle", 660, t, 0.002, 0.08, 0.2),
};
type Sfx = keyof typeof SFX;
const last: Partial<Record<Sfx, number>> = {};
export function sfx(n: Sfx, gap = 0.04) {
    if (!ready || ac.state !== "running") return;
    const t = ac.currentTime;
    if (t - (last[n] ?? -1) < gap) return;
    last[n] = t;
    SFX[n](t);
}

// ---------- 配樂 ----------
const drum = (t: number, v = 1) => {
    tone(music, "sine", 125, t, 0.002, 0.26, 0.95 * v, 40);
    noise(music, "lowpass", 500, 1, t, 0.001, 0.07, 0.4 * v);
};
const snap = (t: number, v = 1) => {
    noise(music, "bandpass", 1700, 0.8, t, 0.001, 0.13, 0.42 * v, 900, true);
    tone(music, "triangle", 240, t, 0.001, 0.08, 0.25 * v, 150);
};
const hat = (t: number, v = 1) => noise(music, "highpass", 7000, 1, t, 0.001, 0.035, 0.12 * v);
const pluck = (n: number, t: number, v = 0.3, d = 0.5) => {
    tone(music, "triangle", hz(n), t, 0.003, d, v, 0, 0, true);
    tone(music, "sawtooth", hz(n), t, 0.002, d * 0.35, v * 0.35, 0, 2600);
};
const pad = (n: number, t: number, d: number, v = 0.05) => {
    tone(music, "sawtooth", hz(n), t, d * 0.3, d * 0.8, v, 0, 900, true);
    tone(music, "sawtooth", hz(n) * 1.006, t, d * 0.3, d * 0.8, v, 0, 900);
};
const lead = (n: number, t: number, d: number, v = 0.13) => {
    tone(music, "square", hz(n), t, 0.012, d, v * 0.55, 0, 2300, true);
    tone(music, "sawtooth", hz(n) * 1.004, t, 0.012, d, v * 0.6, 0, 2600);
};
const _ = 0;
const DAY = {
    bpm: 88,
    bass: [38, 45, 43, 45, 38, 41, 43, 45],
    mel: [
        74,
        _,
        _,
        72,
        69,
        _,
        67,
        _,
        69,
        _,
        _,
        _,
        _,
        _,
        65,
        67,
        69,
        _,
        72,
        _,
        74,
        _,
        _,
        _,
        77,
        _,
        76,
        74,
        72,
        _,
        _,
        _,
        74,
        _,
        _,
        77,
        79,
        _,
        77,
        _,
        74,
        _,
        72,
        _,
        69,
        _,
        _,
        _,
        67,
        _,
        69,
        65,
        62,
        _,
        _,
        _,
        64,
        _,
        67,
        _,
        69,
        _,
        _,
        _,
    ],
};
const NIGHT = {
    bpm: 124,
    bass: [38, 38, 34, 36, 38, 38, 41, 36],
    mel: [
        62,
        _,
        _,
        65,
        _,
        _,
        69,
        _,
        68,
        _,
        69,
        _,
        65,
        _,
        62,
        _,
        62,
        _,
        _,
        65,
        _,
        _,
        70,
        _,
        69,
        _,
        67,
        _,
        65,
        _,
        64,
        _,
        74,
        _,
        _,
        72,
        _,
        _,
        69,
        _,
        70,
        _,
        69,
        _,
        65,
        _,
        67,
        _,
        69,
        _,
        _,
        _,
        72,
        _,
        70,
        69,
        67,
        _,
        64,
        _,
        61,
        _,
        _,
        _,
    ],
};
const BOSS = {
    bpm: 146,
    bass: [38, 39, 38, 36, 34, 34, 33, 33],
    mel: [
        74,
        _,
        74,
        75,
        74,
        _,
        70,
        _,
        69,
        _,
        70,
        69,
        65,
        _,
        _,
        _,
        74,
        _,
        74,
        75,
        77,
        _,
        75,
        _,
        74,
        _,
        72,
        70,
        69,
        _,
        _,
        _,
        81,
        _,
        _,
        79,
        _,
        77,
        _,
        _,
        75,
        _,
        74,
        _,
        70,
        _,
        72,
        _,
        73,
        _,
        _,
        76,
        _,
        _,
        79,
        _,
        81,
        _,
        79,
        76,
        73,
        _,
        69,
        _,
    ],
};
export function setMusic(m: Mode) {
    if (m === mode) return;
    mode = m;
    step = 0;
    if (ready) next = ac.currentTime + 0.15;
}
function sched() {
    if (!ready || ac.state !== "running" || mode === "none") return;
    if (next < ac.currentTime - 0.3) next = ac.currentTime + 0.05;
    while (next < ac.currentTime + 0.25) {
        play(next, step);
        step++;
        next += 60 / (mode === "day" ? DAY : mode === "boss" ? BOSS : NIGHT).bpm / 4;
    }
}
function play(t: number, s: number) {
    const b = Math.floor(s / 16) % 8,
        q = s % 16,
        rep = Math.floor(s / 128);
    if (mode === "day") {
        const r = DAY.bass[b];
        if (q % 4 === 0) pluck(r + (q === 8 ? 7 : 0), t, 0.3, 0.7);
        if (q % 4 === 2) pluck(r + 12 + [0, 7, 12, 7][q >> 2], t, 0.13, 0.35);
        if (s % 2 === 0) {
            const n = DAY.mel[(s >> 1) % 64];
            if (n) pluck(n, t, 0.24, 0.9);
        }
        if (q === 0) {
            pad(r + 24, t, 2.6, 0.03);
            pad(r + 31, t, 2.6, 0.025);
        }
        if (q === 4 || q === 12) hat(t, 0.8);
        return;
    }
    const S = mode === "boss" ? BOSS : NIGHT,
        r = S.bass[b],
        boss = mode === "boss";
    if ([0, 3, 6, 10].includes(q) || (boss && q === 13)) drum(t, q === 0 ? 1 : 0.65);
    if (q === 4 || q === 12) snap(t);
    if (b === 7 && q > 11) snap(t, 0.6);
    if (q % 2 === 0) hat(t, q % 4 ? 1 : 0.5);
    if (q % 2 === 0 || boss) tone(music, "sawtooth", hz(r + (q % 8 === 6 ? 12 : 0)), t, 0.003, 0.13, 0.3, 0, boss ? 900 : 620);
    if (q === 0) {
        pad(r + 24, t, 1.9, 0.05);
        pad(r + 31, t, 1.9, 0.04);
        if (boss) pad(r + 27, t, 1.6, 0.045);
    }
    if (rep % 2 === 1 || b > 3 || boss) {
        if (s % 2 === 0) {
            const n = S.mel[(s >> 1) % 64];
            if (n) lead(n, t, boss ? 0.24 : 0.3);
        }
    } else if (q % 4 === 2) pluck(r + 36 + [0, 3, 7, 3][q >> 2], t, 0.12, 0.3);
}
