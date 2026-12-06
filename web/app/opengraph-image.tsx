import { ImageResponse } from "next/og";
import { heroDataUrl, heroImage } from "@/lib/hero";

export const alt = "Aspis — Know your shield. Liquidation risk for Phoenix perps, in dollars.";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

/** Instrument Serif italic for the tagline; falls back to the default face if Google Fonts is unreachable. */
async function displayFont(): Promise<ArrayBuffer | null> {
  "use cache";
  try {
    const css = await (await fetch("https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@1")).text();
    const url = css.match(/src: url\((.+?)\) format\('(?:opentype|truetype)'\)/)?.[1];
    return url ? await (await fetch(url)).arrayBuffer() : null;
  } catch {
    return null;
  }
}

export default async function OpenGraphImage() {
  const photo = heroDataUrl();
  const aspect = heroImage()?.aspect ?? 1.5;
  const font = await displayFont();
  const photoWidth = Math.round(size.height * aspect);
  // Same rule as the landing: slide left so the face (ends at 75% of the mirrored photo) clears the text at x=700.
  const photoLeft = Math.min(0, Math.round(700 - 40 - photoWidth * 0.75));

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          position: "relative",
          background: "#17161a",
          color: "#f3efe6",
        }}
      >
        {photo && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={photo}
            alt=""
            width={photoWidth}
            height={size.height}
            style={{ position: "absolute", left: photoLeft, top: 0, objectFit: "cover", transform: "scaleX(-1)" }}
          />
        )}
        {/* The landing's grade, approximated with flat layers: lifted blacks, lilac cast, scanlines, text scrim. */}
        {photo && (
          // Lilac cast on the photo only; the ground stays pastel black.
          <div style={{ position: "absolute", top: 0, left: photoLeft, width: photoWidth, height: "100%", display: "flex", background: "rgba(108, 104, 150, 0.3)" }} />
        )}
        <div style={{ position: "absolute", top: 0, left: 0, width: "100%", height: "100%", display: "flex", background: "rgba(23, 22, 26, 0.3)" }} />
        <div
          style={{
            position: "absolute",
            top: 0, left: 0, width: "100%", height: "100%",
            display: "flex",
            background: "repeating-linear-gradient(180deg, rgba(8,8,10,0.16) 0px, rgba(8,8,10,0.16) 1px, transparent 1px, transparent 3px)",
          }}
        />
        <div
          style={{
            position: "absolute",
            top: 0, left: 0, width: "100%", height: "100%",
            display: "flex",
            background: "linear-gradient(90deg, rgba(23,22,26,0) 38%, rgba(23,22,26,0.8) 56%, rgba(23,22,26,0.96) 72%, #17161a 100%)",
          }}
        />

        <div style={{ position: "absolute", left: 56, top: 44, fontSize: 40, fontFamily: font ? "Display" : undefined }}>
          Aspis
        </div>
        <div
          style={{
            position: "absolute",
            left: 700,
            right: 56,
            top: 0,
            bottom: 0,
            display: "flex",
            flexDirection: "column",
            justifyContent: "center",
          }}
        >
          <div
            style={{
              fontSize: 112,
              lineHeight: 0.92,
              fontStyle: "italic",
              fontFamily: font ? "Display" : undefined,
              display: "flex",
              flexDirection: "column",
            }}
          >
            <span>Know your</span>
            <span>shield.</span>
          </div>
          <div style={{ marginTop: 28, fontSize: 30, opacity: 0.9, lineHeight: 1.3, display: "flex", flexDirection: "column" }}>
            <span>Liquidation risk for Phoenix perps,</span>
            <span>in dollars.</span>
          </div>
        </div>
      </div>
    ),
    {
      ...size,
      fonts: font ? [{ name: "Display", data: font, style: "italic", weight: 400 }] : undefined,
    },
  );
}
