using System;
using System.IO;
using System.Speech.Synthesis;
using System.Speech.AudioFormat;

class Program {
    static void Main(string[] args) {
        if (args.Length == 0) return;
        string text = string.Join(" ", args);
        using (var synth = new SpeechSynthesizer()) {
            try { synth.SelectVoiceByHints(VoiceGender.Female); } catch {}
            synth.Rate = 1;
            using (var ms = new MemoryStream()) {
                synth.SetOutputToAudioStream(ms, new SpeechAudioFormatInfo(24000, AudioBitsPerSample.Sixteen, AudioChannel.Mono));
                synth.Speak(text);
                byte[] pcm = ms.ToArray();
                Console.Write(Convert.ToBase64String(pcm));
            }
        }
    }
}
