    float mfFontRotation;

private:
    explicit CoreTextFont(const CoreTextFontFace&, const vcl::font::FontSelectPattern&);

    CTFontRef mpCTFont;
