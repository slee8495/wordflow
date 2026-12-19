import { describe, expect, it } from "vitest";
import { poseProblems, sceneProblems } from "./filmPose";

describe("poseProblems", () => {
  it("flags the prompts behind the two stills the user objected to (2 Samuel 19)", () => {
    expect(
      poseProblems(
        "Shimei, a thin middle-aged Benjamite, lies face down in the wet sand with his arms stretched out toward the king",
      ),
    ).toEqual(["lying in homage"]);
    expect(
      poseProblems("King David places his hands on the shoulders of Barzillai, kissing his cheek in farewell."),
    ).toEqual(["kiss"]);
  });

  it("flags other ways of writing the same moments", () => {
    expect(poseProblems("Araunah lies prostrate with his face to the ground.")).toContain("lying in homage");
    expect(poseProblems("The woman throws herself at his feet.")).toContain("lying in homage");
    expect(poseProblems("She falls flat on her face before the prophet.")).toContain("lying in homage");
    expect(poseProblems("Joab leans in as if to give a kiss of greeting.")).toContain("kiss");
  });

  it("leaves modest poses and unrelated lying figures alone", () => {
    expect(
      poseProblems(
        "Shimei kneels on both knees in the wet sand, body bent forward, forehead lowered toward the ground, palms flat on the earth, seen from the side.",
      ),
    ).toEqual([]);
    expect(poseProblems("David and Barzillai share a respectful embrace, arms around each other's shoulders.")).toEqual([]);
    expect(poseProblems("A soldier spreads a cloak over a still human form lying in the stubble.")).toEqual([]);
    expect(poseProblems("A woven cloth spread flat on the ground, covered with drying grain.")).toEqual([]);
    expect(poseProblems("Michal looks down with cold contempt, lips pressed tight.")).toEqual([]);
  });

  it("lets a reviewed lying figure stay, but never a kiss", () => {
    const idol = "The stone idol of Dagon lies toppled face down before the Ark.";
    expect(sceneProblems({ prompt: idol })).toEqual(["lying in homage"]);
    expect(sceneProblems({ prompt: idol, poseChecked: true })).toEqual([]);
    expect(sceneProblems({ prompt: "He kisses her forehead.", poseChecked: true })).toEqual(["kiss"]);
  });
});
