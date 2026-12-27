// 音效與摸魚時的電梯音樂，全部即時合成，沒有音檔。
// 不用 @/libs/audio 的發聲部分：配樂要排程；靜音設定仍與全站共用。
import { isAudioMuted, setAudioMuted } from "@/libs/audio";

const VOLUME = 0.5;
/** 電梯音樂的四個和弦（頻率） */
const CHORDS = [[262, 330, 392, 494], [220, 262, 330, 392], [294, 349, 440, 523], [196, 247, 349, 440]];

export class Sound {
    private ac: AudioContext | null = null;
    private out!: GainNode;
    private hiss!: AudioBuffer;
    private next = 0;
    private beat = 0;

    /** 要在按下或放開的當下呼叫，否則瀏覽器不准出聲。觸控裝置常常只認「放開」 */
    unlock() {
        if (this.ac) {
            if (this.ac.state !== "running") void this.ac.resume();
            return;
        }
        // 沒有聲音照樣能玩
        if (typeof AudioContext === "undefined") return;
        const ac = new AudioContext();
        this.out = ac.createGain();
        this.out.gain.value = isAudioMuted() ? 0 : VOLUME;
        this.out.connect(ac.destination);
        this.hiss = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
        const data = this.hiss.getChannelData(0);
        for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
        this.ac = ac;
    }
    toggleMute(): boolean {
        const muted = !isAudioMuted();
        setAudioMuted(muted);
        if (this.ac) this.out.gain.value = muted ? 0 : VOLUME;
        return muted;
    }
    close() {
        void this.ac?.close();
        this.ac = null;
    }

    /** 每一幀呼叫：摸魚時放電梯音樂，等級越高越快；工作時只有鍵盤聲 */
    tick(slack: boolean, level: number) {
        if (!this.ac) return;
        const now = this.ac.currentTime;
        if (this.next < now) this.next = now + 0.02;
        while (this.next < now + 0.06) {
            const t = this.next;
            if (!slack) {
                this.noise(t, 0.025, 1800 + Math.random() * 2200, 0.28, 2);
                this.next += 0.05 + Math.random() * 0.09;
                continue;
            }
            const chord = CHORDS[(this.beat >> 3) % 4], i = this.beat % 8;
            if (i % 4 === 0) this.tone(chord[0] / 2, t, 0.3, "triangle", 0.3);
            if (i % 4 === 2) chord.slice(1).forEach((f) => this.tone(f, t, 0.16, "sine", 0.07));
            if ([0, 3, 4, 6].includes(i)) this.tone(chord[((this.beat * 7) >> 1) % 4] * 2, t, 0.2, "triangle", 0.12);
            this.noise(t, 0.03, 7000, i % 2 ? 0.05 : 0.1);
            this.beat++;
            this.next += 0.19 - level * 0.017;
        }
    }
    /** 按下、放開：音樂切換的「唰」一聲 */
    cut() {
        this.next = 0;
        this.play((t) => this.noise(t, 0.09, 900, 0.5, 0.7));
    }
    step(i: number) {
        this.play((t) => {
            this.tone(i % 2 ? 95 : 110, t, 0.12, "sine", 0.7, 45);
            this.noise(t, 0.04, 500, 0.4);
        });
    }
    level(n: number) {
        this.play((t) => [0, 4, 7, 12].forEach((k, i) => this.tone(440 * 2 ** ((k + n * 2) / 12), t + i * 0.05, 0.14, "square", 0.08)));
    }
    look() {
        this.play((t) => {
            this.tone(140, t, 0.4, "sawtooth", 0.22, 70);
            this.tone(148, t, 0.4, "sawtooth", 0.22, 74);
        });
    }
    closeCall() {
        this.play((t) => [988, 1319].forEach((f, i) => this.tone(f, t + i * 0.07, 0.25, "square", 0.09)));
    }
    rattle() {
        this.play((t) => { for (let i = 0; i < 4; i++) this.noise(t + i * 0.05, 0.04, 3500, 0.35, 4); });
    }
    ring() {
        this.play((t) => [660, 880, 660, 880].forEach((f, i) => this.tone(f, t + i * 0.08, 0.08, "sine", 0.22)));
    }
    creak() {
        this.play((t) => this.tone(300, t, 0.35, "sawtooth", 0.06, 520));
    }
    caught() {
        this.play((t) => {
            this.noise(t, 0.5, 300, 0.9, 0.5);
            [220, 233, 311].forEach((f) => this.tone(f, t, 1.1, "sawtooth", 0.2, f * 0.5));
        });
    }
    win() {
        this.play((t) => [523, 659, 784, 1047, 784, 1047].forEach((f, i) => this.tone(f, t + i * 0.12, 0.3, "square", 0.1)));
    }

    private play(make: (now: number) => void) {
        if (this.ac) make(this.ac.currentTime);
    }
    private tone(freq: number, t: number, dur: number, type: OscillatorType, gain: number, to = freq) {
        const o = this.ac!.createOscillator(), g = this.ac!.createGain();
        o.type = type;
        o.frequency.setValueAtTime(freq, t);
        o.frequency.exponentialRampToValueAtTime(to, t + dur);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(gain, t + 0.008);
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        o.connect(g).connect(this.out);
        o.start(t);
        o.stop(t + dur + 0.02);
    }
    private noise(t: number, dur: number, freq: number, gain: number, q = 1) {
        const s = this.ac!.createBufferSource(), f = this.ac!.createBiquadFilter(), g = this.ac!.createGain();
        s.buffer = this.hiss;
        f.type = "bandpass";
        f.frequency.value = freq;
        f.Q.value = q;
        g.gain.setValueAtTime(gain, t);
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        s.connect(f).connect(g).connect(this.out);
        s.start(t, Math.random() * 0.5, dur + 0.02);
    }
}
