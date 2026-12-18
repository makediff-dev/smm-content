import createEspeak from "espeak-ng";
import { z } from "zod";

const narrationSchema = z.object({
  text: z.string().trim().min(1).max(4000),
  voice: z.string().min(1).max(64),
  speed: z.number().min(0.5).max(2),
});

function localVariant(voice: string) {
  const legacyVoices: Record<string, string> = {
    "voice-female-1": "f1",
    "voice-female-2": "f2",
    "voice-male-1": "m1",
    "voice-male-2": "m2",
  };
  if (Object.hasOwn(legacyVoices, voice)) return legacyVoices[voice];
  // Keep saved voice selections usable as stable local approximations.
  const variants = ["f1", "f2", "f3", "f4", "m1", "m2", "m3", "m4", "m5"];
  const index = [...voice].reduce((hash, char) =>
    (hash * 31 + char.charCodeAt(0)) % variants.length, 0);
  return variants[index];
}

export async function POST(request: Request) {
  const input = narrationSchema.safeParse(await request.json().catch(() => null));
  if (!input.success) {
    return Response.json(
      { error: "Для синтеза нужен текст от 1 до 4000 символов, голос и скорость от 0,5 до 2." },
      { status: 400 },
    );
  }

  const { text, voice, speed } = input.data;
  const language = /\p{Script=Cyrillic}/u.test(text) ? "ru" : "en";
  try {
    const engine = await createEspeak({
      // Emscripten expects an ASCII executable name, not the Next.js install path.
      thisProgram: "espeak-ng",
      arguments: [
        "-b", "1",
        "-v", `${language}+${localVariant(voice)}`,
        "-s", String(Math.round(175 * speed)),
        "-w", "/narration.wav",
        "--", text,
      ],
    });
    const wav = Uint8Array.from(engine.FS.readFile("/narration.wav"));
    if (wav.byteLength <= 44) throw new Error("Синтезатор вернул пустой файл");
    return new Response(wav, { headers: { "Content-Type": "audio/wav" } });
  } catch (error) {
    console.error("Не удалось синтезировать озвучку", error);
    return Response.json({ error: "Не удалось создать файл озвучки." }, { status: 500 });
  }
}
