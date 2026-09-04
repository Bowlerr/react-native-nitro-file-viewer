import Foundation

struct NitroTextInteractionPolicy: Equatable {
  let copyingPermitted: Bool
  let externalLinksPermitted: Bool
  let containsLinks: Bool

  var enablesSelection: Bool {
    copyingPermitted || enablesLinkInteraction
  }

  var enablesLinkInteraction: Bool {
    externalLinksPermitted && containsLinks
  }

  var enablesCopyAction: Bool {
    copyingPermitted
  }
}
