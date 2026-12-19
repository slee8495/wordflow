// How the film's stills show two kinds of moment the user found hard to look at (2026-12-19):
// - a kiss of greeting or farewell drawn as a literal kiss ("So gross") — 2 Samuel 19, David and
//   Barzillai at the Jordan;
// - bowing / falling face down before a king drawn as a man lying on his back — 2 Samuel 19, Shimei.
// "앞으로도 계속 이 부분 신경 써 주고" — so the rule goes into every new script prompt, and every
// image prompt (new or saved) is checked before it is drawn.
//
// The image model (Z-Image Turbo) does not understand "no X" and renders "lies face down" as a
// person lying face up, so the fix is wording: describe a kneeling bow and an embrace instead.

export const POSE_RULE =
  `Two kinds of moment must be drawn modestly. ` +
  `(1) A kiss — greeting, farewell, blessing, family, romance or betrayal: show it as a respectful embrace ` +
  `(arms around each other's shoulders, faces apart) or a firm clasp of both hands / forearms; for a betrayal ` +
  `kiss, one man grips the other's shoulder or beard as if to greet him. Never use the word "kiss" or describe ` +
  `lips, mouths or faces touching. ` +
  `(2) Bowing, falling face down or prostrating before a king, a prophet, an angel, God or anyone: show the person ` +
  `KNEELING on both knees, body bent forward, forehead lowered toward the ground, palms flat on the earth, ` +
  `seen from the side. Never use the words "lies", "lying", "prostrate", "face down" or "face to the ground" for ` +
  `such a moment (the image model draws a person lying on his back). ` +
  `A toppled idol, a body of the slain or someone collapsed (not bowing) may stay as written.`;

const RULES: { name: string; re: RegExp }[] = [
  { name: "kiss", re: /\bkiss/i },
  { name: "lips touching", re: /\blips? (touch|touching|meet|meeting|pressed to|pressing to|pressed against)\b/i },
  {
    name: "lying in homage",
    re: new RegExp(
      [
        String.raw`\bprostrat`,
        String.raw`\bface[- ]?down\b`,
        String.raw`\bfacedown\b`,
        String.raw`\bface (pressed )?(to|against|on) the (ground|earth|floor|dust|dirt|sand)`,
        String.raw`\bflat on (his|her|their) (face|faces|belly|bellies|stomach)`,
        String.raw`\bthrows? (himself|herself|themselves) (down|at|before|on)`,
        String.raw`\b(lies|lying|lay|laid) (flat |down )?(before|at (the |his |her )?feet)`,
      ].join("|"),
      "i",
    ),
  },
];

/** Names of the rules an image prompt breaks (empty when it is fine to draw). */
export function poseProblems(prompt: string): string[] {
  return RULES.filter((r) => r.re.test(prompt)).map((r) => r.name);
}

/** Problems still open for a scene: a "lying" match already reviewed and kept is not one; a kiss always is. */
export function sceneProblems(scene: { prompt: string; poseChecked?: true }): string[] {
  const p = poseProblems(scene.prompt);
  return scene.poseChecked ? p.filter((n) => n !== "lying in homage") : p;
}
