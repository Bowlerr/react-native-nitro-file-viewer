enum ResolvedFormat: String, Hashable {
  case pdf, doc, docx, rtf, odt, txt, markdown
  case xls, xlsx, ods, csv, tsv
  case ppt, pptx, pps, ppsx, odp

  var stringValue: String { rawValue }

  init?(fromString value: String) {
    self.init(rawValue: value)
  }
}

enum SupportedFormat: String {
  case auto, pdf, doc, docx, rtf, odt, txt, markdown
  case xls, xlsx, ods, csv, tsv
  case ppt, pptx, pps, ppsx, odp

  var stringValue: String { rawValue }
}

enum TextEncoding {
  case utf8
  case utf16le
  case utf16be
  case windows1252
  case iso88591
}
