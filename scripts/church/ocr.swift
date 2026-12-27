// Reads the text on a bulletin image with macOS's own Vision OCR (Korean + English) — free, local,
// no model call. Prints one recognized line per output line, top to bottom, left column first.
// Run: swift scripts/church/ocr.swift <image>
import Foundation
import Vision
import AppKit

let path = CommandLine.arguments[1]
guard let image = NSImage(contentsOfFile: path),
      let cg = image.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
    FileHandle.standardError.write("cannot read \(path)\n".data(using: .utf8)!)
    exit(1)
}

let request = VNRecognizeTextRequest()
request.recognitionLevel = .accurate
request.recognitionLanguages = ["ko-KR", "en-US"]
request.usesLanguageCorrection = true
try VNImageRequestHandler(cgImage: cg).perform([request])

let lines = (request.results ?? []).compactMap { obs -> (String, CGRect)? in
    guard let text = obs.topCandidates(1).first?.string else { return nil }
    return (text, obs.boundingBox)
}
// Vision's origin is bottom-left. Sort by column (left half / right half), then top to bottom.
let sorted = lines.sorted { a, b in
    let colA = a.1.midX < 0.5 ? 0 : 1
    let colB = b.1.midX < 0.5 ? 0 : 1
    if colA != colB { return colA < colB }
    return a.1.maxY > b.1.maxY
}
for (text, box) in sorted {
    print(String(format: "%.3f\t%.3f\t%.3f\t", box.midX, box.maxY, box.height) + text)
}
