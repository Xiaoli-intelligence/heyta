import Foundation
import ImageIO
import Vision

/// Original-pixel coordinates, top-left origin. No text or images are persisted here.
public struct ScreenText: Codable, Sendable {
    let x, y, w, h: Int
    let text: String

    public static func recognize(_ bytes: Data) throws -> [ScreenText] {
        guard bytes.count <= 16 * 1024 * 1024,
              let source = CGImageSourceCreateWithData(bytes as CFData, nil),
              let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let width = properties[kCGImagePropertyPixelWidth] as? Int,
              let height = properties[kCGImagePropertyPixelHeight] as? Int,
              (1...12000).contains(width), (1...12000).contains(height),
              width * height <= 24_000_000,
              let image = CGImageSourceCreateImageAtIndex(source, 0, nil)
        else { throw CocoaError(.fileReadCorruptFile) }
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        request.recognitionLanguages = ["zh-Hans", "en-US"]
        request.usesLanguageCorrection = false
        try VNImageRequestHandler(cgImage: image).perform([request])
        return (request.results ?? []).compactMap { observation in
            let rect = observation.boundingBox
            guard let text = observation.topCandidates(1).first?.string else { return nil }
            return ScreenText(x: Int(rect.minX * CGFloat(width)), y: Int((1 - rect.maxY) * CGFloat(height)),
                              w: Int(rect.width * CGFloat(width)), h: Int(rect.height * CGFloat(height)), text: text)
        }
    }
}
