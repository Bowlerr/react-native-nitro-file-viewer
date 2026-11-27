#import <Foundation/Foundation.h>
#import <UIKit/UIKit.h>

NS_ASSUME_NONNULL_BEGIN

typedef NS_ENUM(NSInteger, NFVLibreOfficeErrorCode) {
  NFVLibreOfficeErrorCodeNone = 0,
  NFVLibreOfficeErrorCodeEngineUnavailable = 1,
  NFVLibreOfficeErrorCodeInvalidConfiguration = 2,
  NFVLibreOfficeErrorCodeInvalidSource = 3,
  NFVLibreOfficeErrorCodePasswordRequired = 4,
  NFVLibreOfficeErrorCodePasswordRejected = 5,
  NFVLibreOfficeErrorCodeUnsupportedEncryption = 6,
  NFVLibreOfficeErrorCodeLoadFailed = 7,
  NFVLibreOfficeErrorCodeInvalidTile = 8,
  NFVLibreOfficeErrorCodeTileLimitExceeded = 9,
  NFVLibreOfficeErrorCodeRenderFailed = 10,
  NFVLibreOfficeErrorCodePreflightCorrupted = 11,
  NFVLibreOfficeErrorCodePreflightSecurityLimit = 12,
  NFVLibreOfficeErrorCodePreflightTimeout = 13,
  NFVLibreOfficeErrorCodePreflightCellLimit = 14,
  NFVLibreOfficeErrorCodeDecryptedCellLimit = 15,
  NFVLibreOfficeErrorCodeEncryptedDocumentUnsupported = 16,
};

typedef NS_ENUM(NSInteger, NFVLibreOfficeDocumentKind) {
  NFVLibreOfficeDocumentKindText = 0,
  NFVLibreOfficeDocumentKindSpreadsheet = 1,
  NFVLibreOfficeDocumentKindPresentation = 2,
  NFVLibreOfficeDocumentKindDrawing = 3,
  NFVLibreOfficeDocumentKindOther = 4,
};

FOUNDATION_EXPORT NSErrorDomain const NFVLibreOfficeErrorDomain;

@interface NFVLibreOfficeDocumentInfo : NSObject

@property(nonatomic, readonly) NFVLibreOfficeDocumentKind kind;
@property(nonatomic, readonly) NSInteger partCount;
@property(nonatomic, readonly) NSInteger pageCount;
@property(nonatomic, readonly) NSInteger currentPart;
@property(nonatomic, readonly) int64_t widthTwips;
@property(nonatomic, readonly) int64_t heightTwips;

@end

@interface NFVLibreOfficePartInfo : NSObject

@property(nonatomic, readonly, getter=isVisible) BOOL visible;
@property(nonatomic, readonly, getter=isSelected) BOOL selected;
@property(nonatomic, readonly, getter=isRightToLeft) BOOL rightToLeft;
@property(nonatomic, readonly) NSInteger masterPageCount;
@property(nonatomic, readonly) NSInteger mode;

@end

@class NFVLibreOfficeEngine;

typedef NS_ENUM(NSInteger, NFVLibreOfficePresentationStatus) {
  NFVLibreOfficePresentationStatusUnknown = 0,
  NFVLibreOfficePresentationStatusInert = 1,
  NFVLibreOfficePresentationStatusLink = 2,
  NFVLibreOfficePresentationStatusBlocked = 3,
  NFVLibreOfficePresentationStatusAuthored = 4,
  NFVLibreOfficePresentationStatusEmpty = 5,
};

@interface NFVLibreOfficePresentationQuery : NSObject
@property(nonatomic, readonly) NFVLibreOfficePresentationStatus status;
@property(nonatomic, readonly) NSInteger targetPart;
@property(nonatomic, readonly) NSInteger nextPart;
@property(nonatomic, copy, readonly) NSString *uri;
@property(nonatomic, copy, readonly) NSString *text;
@end

@interface NFVLibreOfficeEngineCreationResult : NSObject

@property(nonatomic, strong, readonly, nullable) NFVLibreOfficeEngine *engine;
@property(nonatomic, readonly) NFVLibreOfficeErrorCode errorCode;
@property(nonatomic, copy, readonly) NSString *errorMessage;

@end

@interface NFVLibreOfficeDocument : NSObject

@property(nonatomic, readonly) NFVLibreOfficeDocumentInfo *info;

- (nullable NSString *)partName:(NSInteger)part error:(NSError *_Nullable *_Nullable)error;

- (nullable NFVLibreOfficePartInfo *)partInfo:(NSInteger)part
                                         error:(NSError *_Nullable *_Nullable)error;

- (nullable NSValue *)pageRectangle:(NSInteger)page
                               error:(NSError *_Nullable *_Nullable)error;

- (BOOL)setPart:(NSInteger)part error:(NSError *_Nullable *_Nullable)error;

/// Selects a part and returns its metadata while holding one document lock.
- (nullable NFVLibreOfficeDocumentInfo *)selectPart:(NSInteger)part
                                               error:(NSError *_Nullable *_Nullable)error;

/// Switches mode and reselects the requested slide under one document lock.
- (nullable NFVLibreOfficeDocumentInfo *)setSpeakerNotesVisible:(BOOL)visible
                                               retainingPart:(NSInteger)part
                                                           error:(NSError *_Nullable *_Nullable)error;

- (nullable NSData *)search:(NSString *)query
                  allTables:(BOOL)allTables
                       error:(NSError *_Nullable *_Nullable)error;

- (BOOL)clearSearch:(NSError *_Nullable *_Nullable)error;

- (nullable NSData *)selectCellReference:(NSString *)reference
                              allowRange:(BOOL)allowRange
                                   error:(NSError *_Nullable *_Nullable)error;

- (nullable NSData *)selectCellAtXTwips:(NSInteger)xTwips
                                 yTwips:(NSInteger)yTwips
                                  error:(NSError *_Nullable *_Nullable)error;

- (nullable NSData *)selectTextAtXTwips:(NSInteger)xTwips
                                 yTwips:(NSInteger)yTwips
                                  error:(NSError *_Nullable *_Nullable)error;

/// Returns a bounded UTF-8 hyperlink callback payload, or an empty string.
- (nullable NSString *)activateLinkAtXTwips:(NSInteger)xTwips
                                     yTwips:(NSInteger)yTwips
                                      error:(NSError *_Nullable *_Nullable)error;

- (BOOL)clearSelection:(NSError *_Nullable *_Nullable)error;

- (nullable NFVLibreOfficePresentationQuery *)presentationPoint:(NSInteger)part
  notesMode:(BOOL)notesMode xTwips:(NSInteger)xTwips yTwips:(NSInteger)yTwips
  error:(NSError *_Nullable *_Nullable)error;
- (nullable NFVLibreOfficePresentationQuery *)presentationNotes:(NSInteger)part
  currentPart:(NSInteger)currentPart notesMode:(BOOL)notesMode
  error:(NSError *_Nullable *_Nullable)error;

/// Returns a zero-copy image whose pixel storage owns the native tile until
/// Core Graphics releases it.
- (nullable UIImage *)renderPart:(NSInteger)part
                      pixelWidth:(NSInteger)pixelWidth
                     pixelHeight:(NSInteger)pixelHeight
                          xTwips:(NSInteger)xTwips
                          yTwips:(NSInteger)yTwips
                      widthTwips:(NSInteger)widthTwips
                     heightTwips:(NSInteger)heightTwips
                           error:(NSError *_Nullable *_Nullable)error;

/// Idempotently releases the native document and all document-owned tiles.
- (void)close;

@end

@interface NFVLibreOfficeEngine : NSObject

@property(class, nonatomic, readonly, getter=isCompiled) BOOL compiled;

+ (NFVLibreOfficeEngineCreationResult *)createWithInstallPath:(NSString *)installPath
                                               userProfileURL:(NSURL *)userProfileURL
                                                 maxTileBytes:(NSUInteger)maxTileBytes;

+ (BOOL)preflightFileURL:(NSURL *)fileURL
    maxDecompressedSizeBytes:(uint64_t)maxDecompressedSizeBytes
                maxXMLDepth:(uint32_t)maxXMLDepth
        maxRelationshipCount:(uint32_t)maxRelationshipCount
        maxSharedStringCount:(uint32_t)maxSharedStringCount
               maxStyleCount:(uint32_t)maxStyleCount
             maxFormulaCount:(uint32_t)maxFormulaCount
             maxFormulaDepth:(uint32_t)maxFormulaDepth
                 maxRowCount:(uint32_t)maxRowCount
              maxColumnCount:(uint32_t)maxColumnCount
       maxPopulatedCellCount:(uint64_t)maxPopulatedCellCount
      maxEmbeddedObjectCount:(uint32_t)maxEmbeddedObjectCount
       maxDecodedImagePixels:(uint64_t)maxDecodedImagePixels
maxProcessingTimeMilliseconds:(uint32_t)maxProcessingTimeMilliseconds
                       error:(NSError *_Nullable *_Nullable)error;

- (nullable instancetype)initWithInstallPath:(NSString *)installPath
                              userProfileURL:(NSURL *)userProfileURL
                                maxTileBytes:(NSUInteger)maxTileBytes
                                       error:(NSError *_Nullable *_Nullable)error;

- (nullable NFVLibreOfficeDocument *)openFileURL:(NSURL *)fileURL
                                    passwordData:(nullable NSMutableData *)passwordData
                                     hasPassword:(BOOL)hasPassword
                               maxWorksheetCount:(uint32_t)maxWorksheetCount
                                      maxRowCount:(uint32_t)maxRowCount
                                   maxColumnCount:(uint32_t)maxColumnCount
                            maxPopulatedCellCount:(uint64_t)maxPopulatedCellCount
                         maxDecompressedSizeBytes:(uint64_t)maxDecompressedSizeBytes
                            maxRelationshipCount:(uint32_t)maxRelationshipCount
                   maxProcessingTimeMilliseconds:(uint32_t)maxProcessingTimeMilliseconds
                                           error:(NSError *_Nullable *_Nullable)error;

- (void)trimMemory;
- (void)close;

@end

NS_ASSUME_NONNULL_END
