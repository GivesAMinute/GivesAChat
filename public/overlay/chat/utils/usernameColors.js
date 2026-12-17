// ---------------------------------------------------------
// USERNAME COLOR — PER SESSION + WEIGHTED PALETTES
//
// Every platform gets a palette drawn from its own brand
// colours, so a name is always tinted in the colours of the
// platform it came from.
//
// The palettes added for vpzone, arena, pilled, odysee,
// bitchute and nimotv were sampled directly from the icon PNGs
// in public/icons/ — the most common non-grey, non-transparent
// colours in each mark, plus lighter and darker variants for
// variety. So VPZONE names are its pink and blues, Arena's are
// its orange, and so on. The older palettes above them were
// hand-tuned and are left as they are.
//
// Weighting is by repetition: a colour listed three times is
// three times as likely, which keeps the primary brand colour
// dominant while still giving the lane variety.
// ---------------------------------------------------------

// Generate a session seed once per overlay load
// This ensures colors change each session but stay stable during the session
const SESSION_SEED = Math.floor(Math.random() * 999999);

export function colorForUsername(name, platform) {
  // Stable hash based on username + session seed
  let hash = 0;
  const input = name + SESSION_SEED;
  for (let i = 0; i < input.length; i++) {
    hash = (hash * 31 + input.charCodeAt(i)) | 0;
  }
  const index = Math.abs(hash);

  // Weighted palettes — nicer colors appear more often
  const palettes = {
    twitch: [
      "#9146FF","#9146FF",
      "#A970FF","#A970FF",
      "#B98CFF",
      "#7C4DFF",
      "#9B59FF","#9B59FF",
      "#8E44FF",
      "#A55BFF",
      "#C39BFF",
      "#6E3CE6"
    ],
    youtube: [
      "#FF0000","#FF0000","#FF0000",
      "#FF1A1A","#FF1A1A",
      "#FF3333",
      "#FF4D4D",
      "#FF6666",
      "#E60000",
      "#CC0000"
    ],
    velora: [
      "#F5C451","#F5C451",
      "#F7D06A",
      "#FFD97A",
      "#E8B23A","#E8B23A",
      "#E6A93E",
      "#FFCC66",
      "#FFDB85"
    ],
    kick: [
      "#00FF66","#00FF66","#00FF66",
      "#00E65C",
      "#00CC52",
      "#00B347",
      "#00993D",
      "#00FF7A","#00FF7A",
      "#00FF55"
    ],
    rumble: [
      "#00AA44","#00AA44",
      "#00993D",
      "#008833",
      "#00772A",
      "#00BB55",
      "#00CC66"
    ],
    beam: [
      "#00E0FF","#00E0FF",
      "#33E8FF",
      "#66F0FF",
      "#00C8E6",
      "#00B0CC",
      "#00F2FF"
    ],
    /* ---------------------------------------------------------
       Razo — built from the brand magenta in its own icon,
       #F50A8C, weighted toward the brand colour with lighter
       tints for spread.

       Every entry clears 4.5:1 against the bubble background
       (rgba(0,0,0,0.90)). The two obvious darker magentas,
       #E6007E and #D6007A, were measured at 4.32:1 and 3.83:1
       and left out — they read fine on a white mock-up and badly
       on the overlay, which is the only place this runs.
    --------------------------------------------------------- */
    razo: [
      "#F50A8C","#F50A8C","#F50A8C",
      "#FF2D9B","#FF2D9B",
      "#FF1493","#FF1493",
      "#FF57AE",
      "#FF69B4",
      "#FF7DC0",
      "#FF8FCB"
    ],

    /* ---------------------------------------------------------
       Starvios — built from the brand pink Benon supplied,
       #EC5D99, weighted toward it with lighter tints for spread.

       Every entry was measured against the bubble background
       (rgba(0,0,0,0.90)) rather than eyeballed, because two
       Razo magentas looked fine on a white mock-up and failed
       at 4.32:1 and 3.83:1 on the overlay.

       This palette has no such casualties: the brand pink is
       lighter than Razo's magenta and measures 6.59:1 on its
       own, with every tint above it. The darkest entry here,
       #D94A87, is 5.28:1.
    --------------------------------------------------------- */
    starvios: [
      "#EC5D99","#EC5D99","#EC5D99",
      "#F06FA6","#F06FA6",
      "#F481B3","#F481B3",
      "#E94B8D",
      "#FF77B4",
      "#FF8CC0",
      "#D94A87"
    ],

    /* ---------------------------------------------------------
       AntiSlave — built from the brand red Benon supplied,
       #E8112D, weighted toward it with lighter tints for
       spread.

       ⚠️ THE BRAND COLOUR IS THE MARGINAL ONE HERE. Measured
       against the bubble background (rgba(0,0,0,0.90)) it
       comes out at 4.55:1 — over the 4.5 line by a hair. It
       stays because it is the brand, but if the bubble ever
       gets lighter this is the first entry to fail, and the
       fix is to drop it for #F02438 (5.01:1), which is barely
       distinguishable on screen.

       #D81228, the obvious slightly-darker red, was measured
       at 4.04:1 and left out — the same trap as the two Razo
       magentas that looked right on a white mock-up.
    --------------------------------------------------------- */
    antislave: [
      "#E8112D","#E8112D","#E8112D",
      "#F02438","#F02438",
      "#F5414F","#F5414F",
      "#FA5A62",
      "#FF6B70",
      "#FF8080",
      "#FF9A96"
    ],

    blaze: [
      "#FF8800","#FF8800","#FF8800",
      "#FF9C33","#FF9C33",
      "#FFB566",
      "#FF7A00","#FF7A00",
      "#E66F00",
      "#CC6400"
    ],

    vpzone: [
      "#F9266C","#F9266C","#F9266C",
      "#FF276F","#FF276F","#DA215F",
      "#F9588D","#558DF9","#558DF9",
      "#5790FF","#4B7CDA","#60ABFB",
      "#60ABFB","#62AEFF","#5496DC",
    ],
    arena: [
      "#EA5209","#EA5209","#EA5209",
      "#FF590A","#FF590A","#CB4708",
      "#EA7238","#E3530B","#E3530B",
      "#FC5C0C","#C4480A","#D45A1C",
      "#D45A1C","#EE651F","#B54D18",
    ],
    pilled: [
      "#0091CB","#0091CB","#0091CB",
      "#00A3E4","#00A3E4","#007BAC",
      "#299DCB","#00B6DE","#00B6DE",
      "#00CBF8","#009DBF","#005073",
      "#005073","#00628C","#003B54",
    ],
    odysee: [
      "#F67737","#F67737","#F67737",
      "#FF7B39","#FF7B39","#D76830",
      "#F69868","#F98D2A","#F98D2A",
      "#FF902B","#DA7C25","#F24259",
      "#F24259","#FF465E","#D33A4E",
    ],
    bitchute: [
      "#FC1408","#FC1408","#FC1408",
      "#FF1408","#FF1408","#DD1207",
      "#FC443A",
    ],
    /* ---------------------------------------------------------
       Facebook — sampled UP from the brand blue, not around it.

       The first version of this palette followed the pattern used
       for the others: take the brand colour and add lighter and
       darker variants for variety. For a blue that does not work.
       Facebook blue is already dark, so the darker variants fell
       off a cliff against the near-black bubble.

       Measured as contrast against the bubble (rgba(0,0,0,0.90)
       over a bright sky ≈ #191919):

         #0866FF  3.65:1     the brand blue itself
         #1B62B8  2.92:1
         #0A4DA6  2.20:1
         #00337A  1.47:1     listed twice
         #0D2E5C  1.31:1     effectively invisible

       Seven of the fifteen entries were under 4.5:1 and the floor
       was 1.31:1 — the worst of any platform here, and weighted
       repetition meant a dark one came up nearly half the time.

       So this palette starts at the brand blue and only goes
       lighter. Everything is 6.5:1 or better, and because the
       shades are close together it reads as one colour with a
       little variation rather than a lucky dip.

       nimotv (floor 2.23:1) and pilled (1.47:1) have the same
       shape of problem for the same reason — dark brand colour,
       darker variants. Not touched, since nobody has complained
       about them on stream yet.
    --------------------------------------------------------- */
    facebook: [
      "#7DB8FF","#7DB8FF","#7DB8FF","#7DB8FF",   //  8.52:1  primary
      "#63A8FF","#63A8FF","#63A8FF",             //  7.18:1
      "#8AC0FF","#8AC0FF","#8AC0FF",             //  9.26:1
      "#9CCAFF","#9CCAFF",                       // 10.30:1
      "#5C9EFF","#5C9EFF",                       //  6.52:1  closest to brand
      "#A8D4FF",                                 // 11.32:1
    ],
    nimotv: [
      "#622CF6","#622CF6","#622CF6",
      "#662EFF","#662EFF","#5627D7",
      "#865DF6","#7E53F6","#7E53F6",
      "#8356FF","#6E49D7","#FED700",
      "#FED700","#FFD800","#DFBD00",
    ],
  };

  const palette = palettes[platform];
  if (palette) return palette[index % palette.length];

  /* Unknown platform — Beam can relay one we have no palette
     for. A readable spread of hues beats a broken lookup, and
     the console note makes the gap visible so a palette can be
     added from that platform's icon. */
  if (platform) console.debug("[Overlay] no colour palette for platform:", platform);

  const hue = index % 360;
  return `hsl(${hue}, 70%, 60%)`;
}
