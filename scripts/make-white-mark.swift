import AppKit
import Foundation

let arguments = CommandLine.arguments
guard arguments.count == 3 else {
  fputs("Usage: make-white-mark <input.png> <output.png>\n", stderr)
  exit(64)
}

let inputURL = URL(fileURLWithPath: arguments[1])
let outputURL = URL(fileURLWithPath: arguments[2])
guard let image = NSImage(contentsOf: inputURL) else {
  fputs("Could not load input image.\n", stderr)
  exit(1)
}

let width = 120
let height = 120
let bytesPerRow = width * 4
var pixels = [UInt8](repeating: 0, count: height * bytesPerRow)
let colorSpace = CGColorSpaceCreateDeviceRGB()

guard let context = CGContext(
  data: &pixels, width: width, height: height, bitsPerComponent: 8,
  bytesPerRow: bytesPerRow, space: colorSpace,
  bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
) else { exit(1) }

context.interpolationQuality = .high
guard let cgImage = image.cgImage(forProposedRect: nil, context: nil, hints: nil) else { exit(1) }
context.draw(cgImage, in: CGRect(x: 0, y: 0, width: width, height: height))

let alphaThreshold: UInt8 = 80
var occupied = [Bool](repeating: false, count: width * height)
for y in 0..<height {
  for x in 0..<width {
    occupied[y * width + x] = pixels[y * bytesPerRow + x * 4 + 3] >= alphaThreshold
  }
}

var visited = [Bool](repeating: false, count: width * height)
var largest: [Int] = []
let directions = [(-1, 0), (1, 0), (0, -1), (0, 1)]

for start in 0..<(width * height) where occupied[start] && !visited[start] {
  var component: [Int] = []
  var queue = [start]
  visited[start] = true
  var cursor = 0
  while cursor < queue.count {
    let current = queue[cursor]
    cursor += 1
    component.append(current)
    let x = current % width
    let y = current / width
    for (dx, dy) in directions {
      let nx = x + dx
      let ny = y + dy
      guard nx >= 0, nx < width, ny >= 0, ny < height else { continue }
      let next = ny * width + nx
      if occupied[next] && !visited[next] {
        visited[next] = true
        queue.append(next)
      }
    }
  }
  if component.count > largest.count { largest = component }
}

pixels = [UInt8](repeating: 0, count: height * bytesPerRow)
for index in largest {
  let offset = (index / width) * bytesPerRow + (index % width) * 4
  pixels[offset] = 255
  pixels[offset + 1] = 255
  pixels[offset + 2] = 255
  pixels[offset + 3] = 255
}

guard let outputContext = CGContext(
  data: &pixels, width: width, height: height, bitsPerComponent: 8,
  bytesPerRow: bytesPerRow, space: colorSpace,
  bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
), let outputImage = outputContext.makeImage() else { exit(1) }

let bitmap = NSBitmapImageRep(cgImage: outputImage)
guard let png = bitmap.representation(using: .png, properties: [:]) else { exit(1) }
try png.write(to: outputURL)
