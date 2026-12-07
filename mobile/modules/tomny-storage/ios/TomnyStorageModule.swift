import ExpoModulesCore
import Foundation

public class TomnyStorageModule: Module {
  public func definition() -> ModuleDefinition {
    Name("TomnyStorage")
    // No caller-controlled paths: only our app-private upload staging directory.
    AsyncFunction("excludeUploadDirectoryFromBackup") { () -> Bool in
      let fm = FileManager.default
      let documents = try fm.url(for: .documentDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
      var directory = documents.appendingPathComponent("tomny-upload-v1", isDirectory: true)
      try fm.createDirectory(at: directory, withIntermediateDirectories: true, attributes: nil)
      var values = URLResourceValues()
      values.isExcludedFromBackup = true
      try directory.setResourceValues(values)
      // Reapply to existing staged files as well (migration from older versions).
      let files = try fm.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil, options: [])
      for var file in files {
        if file.pathExtension == "bin" {
          try file.setResourceValues(values)
        }
      }
      return try directory.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup == true
    }
  }
}
