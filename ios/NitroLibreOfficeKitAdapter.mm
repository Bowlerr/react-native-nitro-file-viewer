#import "NitroLibreOfficeKitAdapter.h"

#include "../cpp/libreoffice/NitroLibreOfficeKitC.h"
#include "../cpp/libreoffice/NitroLibreOfficeKitParsing.hpp"

#include <cstdlib>
#include <cstring>
#include <memory>
#include <mutex>
#include <pthread.h>
#include <string>

NSErrorDomain const NFVLibreOfficeErrorDomain = @"com.margelo.nitro.fileviewer.libreoffice";

namespace {

namespace parsing = margelo::nitro::fileviewer::libreoffice::detail;

NSError *makeError(const NFVLOError &error) {
  NSString *message = error.message[0] == '\0'
      ? @"LibreOfficeKit operation failed."
      : [NSString stringWithUTF8String:error.message];
  return [NSError errorWithDomain:NFVLibreOfficeErrorDomain
                             code:static_cast<NSInteger>(error.code)
                         userInfo:@{NSLocalizedDescriptionKey : message}];
}

NFVLibreOfficeDocumentKind mapKind(NFVLODocumentKind kind) {
  switch (kind) {
    case NFV_LOK_DOCUMENT_TEXT:
      return NFVLibreOfficeDocumentKindText;
    case NFV_LOK_DOCUMENT_SPREADSHEET:
      return NFVLibreOfficeDocumentKindSpreadsheet;
    case NFV_LOK_DOCUMENT_PRESENTATION:
      return NFVLibreOfficeDocumentKindPresentation;
    case NFV_LOK_DOCUMENT_DRAWING:
      return NFVLibreOfficeDocumentKindDrawing;
    case NFV_LOK_DOCUMENT_OTHER:
      return NFVLibreOfficeDocumentKindOther;
  }
}

void releaseTile(void *info, const void *, size_t) {
  nfv_lok_tile_destroy(static_cast<NFVLOTileHandle *>(info));
}

}  // namespace

@interface NFVLibreOfficeDocumentInfo ()

@property(nonatomic, readwrite) NFVLibreOfficeDocumentKind kind;
@property(nonatomic, readwrite) NSInteger partCount;
@property(nonatomic, readwrite) NSInteger pageCount;
@property(nonatomic, readwrite) NSInteger currentPart;
@property(nonatomic, readwrite) int64_t widthTwips;
@property(nonatomic, readwrite) int64_t heightTwips;

@end

@implementation NFVLibreOfficeDocumentInfo
@end

@interface NFVLibreOfficePartInfo ()

@property(nonatomic, readwrite, getter=isVisible) BOOL visible;
@property(nonatomic, readwrite, getter=isSelected) BOOL selected;
@property(nonatomic, readwrite, getter=isRightToLeft) BOOL rightToLeft;
@property(nonatomic, readwrite) NSInteger masterPageCount;
@property(nonatomic, readwrite) NSInteger mode;

@end

@implementation NFVLibreOfficePartInfo
@end

@interface NFVLibreOfficePresentationQuery ()
@property(nonatomic, readwrite) NFVLibreOfficePresentationStatus status;
@property(nonatomic, readwrite) NSInteger targetPart;
@property(nonatomic, readwrite) NSInteger nextPart;
@property(nonatomic, copy, readwrite) NSString *uri;
@property(nonatomic, copy, readwrite) NSString *text;
@end

@implementation NFVLibreOfficePresentationQuery
@end

namespace {
NFVLibreOfficePresentationQuery *presentationResult(const NFVLOPresentationQueryResult& raw) {
  auto *value = [NFVLibreOfficePresentationQuery new];
  value.status = static_cast<NFVLibreOfficePresentationStatus>(raw.status);
  value.targetPart = raw.target_part;
  value.nextPart = raw.next_part;
  value.uri = [[NSString alloc] initWithBytes:raw.uri length:raw.uri_size encoding:NSUTF8StringEncoding];
  value.text = [[NSString alloc] initWithBytes:raw.text length:raw.text_size encoding:NSUTF8StringEncoding];
  return value;
}
}

@interface NFVLibreOfficeEngineCreationResult ()

@property(nonatomic, strong, readwrite, nullable) NFVLibreOfficeEngine *engine;
@property(nonatomic, readwrite) NFVLibreOfficeErrorCode errorCode;
@property(nonatomic, copy, readwrite) NSString *errorMessage;

@end

@implementation NFVLibreOfficeEngineCreationResult
@end

namespace {

constexpr size_t kEngineBootstrapStackSizeBytes = 8U * 1024U * 1024U;

struct EngineBootstrapContext {
  __strong NSString *installPath = nil;
  __strong NSURL *userProfileURL = nil;
  NSUInteger maxTileBytes = 0;
  __strong NFVLibreOfficeEngine *engine = nil;
  __strong NSError *error = nil;
};

void *bootstrapEngine(void *rawContext) {
  auto *context = static_cast<EngineBootstrapContext *>(rawContext);
  @autoreleasepool {
    NSError *error = nil;
    context->engine =
        [[NFVLibreOfficeEngine alloc] initWithInstallPath:context->installPath
                                          userProfileURL:context->userProfileURL
                                            maxTileBytes:context->maxTileBytes
                                                   error:&error];
    context->error = error;
  }
  return nullptr;
}

NSError *bootstrapError(NSString *message) {
  return [NSError errorWithDomain:NFVLibreOfficeErrorDomain
                             code:NFVLibreOfficeErrorCodeEngineUnavailable
                         userInfo:@{NSLocalizedDescriptionKey : message}];
}

BOOL configureBootstrapEnvironment(NSString *installPath,
                                   NSURL *userProfileURL,
                                   NSError **error) {
  auto *fileManager = [NSFileManager defaultManager];
  NSURL *programURL = [NSURL fileURLWithPath:installPath isDirectory:YES];
  NSURL *resourceRootURL = programURL.URLByDeletingLastPathComponent;
  NSURL *unoConfigurationURL =
      [resourceRootURL URLByAppendingPathComponent:@"unorc" isDirectory:NO];
  NSURL *icuDataURL =
      [resourceRootURL URLByAppendingPathComponent:@"ICU.dat" isDirectory:NO];
  NSURL *typeRegistryURL =
      [resourceRootURL URLByAppendingPathComponent:@"udkapi.rdb" isDirectory:NO];
  NSURL *officeTypeRegistryURL =
      [resourceRootURL URLByAppendingPathComponent:@"offapi.rdb" isDirectory:NO];
  NSURL *serviceRegistryURL =
      [resourceRootURL URLByAppendingPathComponent:@"services.rdb" isDirectory:NO];
  NSURL *officeServiceRegistryURL =
      [resourceRootURL URLByAppendingPathComponent:@"services/services.rdb"
                                        isDirectory:NO];
  NSURL *registryURL =
      [resourceRootURL URLByAppendingPathComponent:@"share/registry" isDirectory:YES];

  for (NSURL *requiredURL in @[
         unoConfigurationURL,
         icuDataURL,
         typeRegistryURL,
         officeTypeRegistryURL,
         serviceRegistryURL,
         officeServiceRegistryURL,
       ]) {
    if (![fileManager fileExistsAtPath:requiredURL.path]) {
      if (error != nullptr) {
        *error = bootstrapError(@"The packaged LibreOffice runtime is incomplete.");
      }
      return NO;
    }
  }
  BOOL registryIsDirectory = NO;
  if (![fileManager fileExistsAtPath:registryURL.path
                         isDirectory:&registryIsDirectory] ||
      !registryIsDirectory) {
    if (error != nullptr) {
      *error = bootstrapError(@"The packaged LibreOffice registry is unavailable.");
    }
    return NO;
  }

  NSURL *bootstrapURL = [userProfileURL.URLByDeletingLastPathComponent
      URLByAppendingPathComponent:@"nitro-file-viewer-fundamentalrc"
                   isDirectory:NO];
  NSString *resourceRoot = resourceRootURL.absoluteString;
  NSString *registry = registryURL.absoluteString;
  NSString *configuration = [NSString stringWithFormat:
      @"[Bootstrap]\n"
      @"BRAND_BASE_DIR=%@\n"
      @"BRAND_INI_DIR=%@\n"
      @"BRAND_SHARE_SUBDIR=share\n"
      @"BRAND_SHARE_RESOURCE_SUBDIR=program/resource\n"
      @"CONFIGURATION_LAYERS=xcsxcu:%@  res:%@\n"
      @"LO_LIB_DIR=%@\n"
      @"UNO_TYPES=%@  %@\n"
      @"UNO_SERVICES=%@  %@\n"
      @"OSL_SOCKET_PATH=%@\n",
      resourceRoot,
      resourceRoot,
      registry,
      registry,
      [resourceRootURL URLByAppendingPathComponent:@"lib" isDirectory:YES]
          .absoluteString,
      typeRegistryURL.absoluteString,
      officeTypeRegistryURL.absoluteString,
      serviceRegistryURL.absoluteString,
      officeServiceRegistryURL.absoluteString,
      userProfileURL.URLByDeletingLastPathComponent.path];
  NSData *configurationData =
      [configuration dataUsingEncoding:NSUTF8StringEncoding];
  NSError *writeError = nil;
  if (configurationData == nil ||
      ![configurationData writeToURL:bootstrapURL
                             options:NSDataWritingAtomic
                               error:&writeError] ||
      ![fileManager setAttributes:@{NSFilePosixPermissions : @0600}
                     ofItemAtPath:bootstrapURL.path
                            error:&writeError]) {
    if (error != nullptr) {
      *error = bootstrapError(
          @"The offline renderer could not create its private bootstrap configuration.");
    }
    return NO;
  }

  if (setenv("URE_BOOTSTRAP", bootstrapURL.absoluteString.UTF8String, 1) != 0 ||
      setenv("URE_UNO_INI_URI", unoConfigurationURL.absoluteString.UTF8String, 1) != 0 ||
      setenv("LIBREOFFICE_ICU_DATA", icuDataURL.fileSystemRepresentation, 1) != 0) {
    if (error != nullptr) {
      *error = bootstrapError(
          @"The offline renderer could not configure LibreOfficeKit.");
    }
    return NO;
  }
  return YES;
}

}  // namespace

@interface NFVLibreOfficeDocument () {
  NFVLODocumentHandle *_handle;
  std::mutex _handleMutex;
}

@property(nonatomic, strong) NFVLibreOfficeEngine *engineOwner;

- (instancetype)initWithHandle:(NFVLODocumentHandle *)handle
                         engine:(NFVLibreOfficeEngine *)engine;

@end

@interface NFVLibreOfficeEngine () {
  NFVLOEngineHandle *_handle;
  std::mutex _handleMutex;
}
@end

@implementation NFVLibreOfficeDocument

- (instancetype)initWithHandle:(NFVLODocumentHandle *)handle
                         engine:(NFVLibreOfficeEngine *)engine {
  self = [super init];
  if (self != nil) {
    _handle = handle;
    _engineOwner = engine;
  }
  return self;
}

- (void)dealloc {
  [self close];
}

- (NFVLibreOfficeDocumentInfo *)info {
  std::scoped_lock lock(_handleMutex);
  auto *result = [NFVLibreOfficeDocumentInfo new];
  if (_handle == nullptr) {
    return result;
  }

  NFVLODocumentInfo raw{};
  NFVLOError error{};
  if (nfv_lok_document_get_info(_handle, &raw, &error) == 0) {
    return result;
  }
  result.kind = mapKind(raw.kind);
  result.partCount = raw.part_count;
  result.pageCount = raw.page_count;
  result.currentPart = raw.current_part;
  result.widthTwips = raw.width_twips;
  result.heightTwips = raw.height_twips;
  return result;
}

- (NSValue *)pageRectangle:(NSInteger)page error:(NSError **)error {
  std::scoped_lock lock(_handleMutex);
  if (_handle == nullptr) {
    return nil;
  }
  NFVLOPageRectangle rectangle{};
  NFVLOError nativeError{};
  if (nfv_lok_document_get_page_rectangle(
          _handle, static_cast<int32_t>(page), &rectangle, &nativeError) == 0) {
    if (error != nullptr) {
      *error = makeError(nativeError);
    }
    return nil;
  }
  return [NSValue valueWithCGRect:CGRectMake(
      static_cast<CGFloat>(rectangle.x_twips),
      static_cast<CGFloat>(rectangle.y_twips),
      static_cast<CGFloat>(rectangle.width_twips),
      static_cast<CGFloat>(rectangle.height_twips))];
}

- (NSString *)partName:(NSInteger)part error:(NSError **)error {
  std::scoped_lock lock(_handleMutex);
  if (_handle == nullptr) {
    return nil;
  }
  char output[NFV_LOK_PART_NAME_CAPACITY]{};
  NFVLOError nativeError{};
  if (nfv_lok_document_get_part_name(
          _handle,
          static_cast<int32_t>(part),
          output,
          sizeof(output),
          &nativeError) == 0) {
    if (error != nullptr) {
      *error = makeError(nativeError);
    }
    return nil;
  }
  return [NSString stringWithUTF8String:output];
}

- (NFVLibreOfficePartInfo *)partInfo:(NSInteger)part error:(NSError **)error {
  std::scoped_lock lock(_handleMutex);
  if (_handle == nullptr) {
    return nil;
  }
  NFVLOPartInfo raw{};
  NFVLOError nativeError{};
  if (nfv_lok_document_get_part_info_for_worksheet_navigation(
          _handle, static_cast<int32_t>(part), &raw, &nativeError) == 0) {
    if (error != nullptr) {
      *error = makeError(nativeError);
    }
    return nil;
  }
  auto *result = [NFVLibreOfficePartInfo new];
  result.visible = raw.visible != 0;
  result.selected = raw.selected != 0;
  result.rightToLeft = raw.right_to_left != 0;
  result.masterPageCount = raw.master_page_count;
  result.mode = raw.mode;
  return result;
}

- (BOOL)setPart:(NSInteger)part error:(NSError **)error {
  std::scoped_lock lock(_handleMutex);
  if (_handle == nullptr) {
    if (error != nullptr) {
      *error = [NSError errorWithDomain:NFVLibreOfficeErrorDomain
                                   code:NFVLibreOfficeErrorCodeRenderFailed
                               userInfo:@{NSLocalizedDescriptionKey : @"Document is closed."}];
    }
    return NO;
  }
  NFVLOError nativeError{};
  if (nfv_lok_document_set_part(_handle, static_cast<int32_t>(part), &nativeError) == 0) {
    if (error != nullptr) {
      *error = makeError(nativeError);
    }
    return NO;
  }
  return YES;
}

- (NFVLibreOfficeDocumentInfo *)selectPart:(NSInteger)part error:(NSError **)error {
  std::scoped_lock lock(_handleMutex);
  if (_handle == nullptr) {
    if (error != nullptr) {
      *error = [NSError errorWithDomain:NFVLibreOfficeErrorDomain
                                   code:NFVLibreOfficeErrorCodeRenderFailed
                               userInfo:@{NSLocalizedDescriptionKey : @"Document is closed."}];
    }
    return nil;
  }
  NFVLOError nativeError{};
  if (nfv_lok_document_set_part(_handle, static_cast<int32_t>(part), &nativeError) == 0) {
    if (error != nullptr) {
      *error = makeError(nativeError);
    }
    return nil;
  }
  NFVLODocumentInfo raw{};
  if (nfv_lok_document_get_info(_handle, &raw, &nativeError) == 0) {
    if (error != nullptr) {
      *error = makeError(nativeError);
    }
    return nil;
  }
  auto *result = [NFVLibreOfficeDocumentInfo new];
  result.kind = mapKind(raw.kind);
  result.partCount = raw.part_count;
  result.pageCount = raw.page_count;
  result.currentPart = raw.current_part;
  result.widthTwips = raw.width_twips;
  result.heightTwips = raw.height_twips;
  return result;
}

- (NFVLibreOfficeDocumentInfo *)setSpeakerNotesVisible:(BOOL)visible
                                      retainingPart:(NSInteger)part
                                                  error:(NSError **)error {
  std::scoped_lock lock(_handleMutex);
  if (_handle == nullptr) {
    if (error != nullptr) {
      *error = [NSError errorWithDomain:NFVLibreOfficeErrorDomain
                                   code:NFVLibreOfficeErrorCodeRenderFailed
                               userInfo:@{NSLocalizedDescriptionKey : @"Document is closed."}];
    }
    return nil;
  }
  NFVLOError nativeError{};
  if (nfv_lok_document_set_part_mode(
          _handle,
          visible ? NFV_LOK_PART_MODE_NOTES : NFV_LOK_PART_MODE_SLIDES,
          &nativeError) == 0) {
    if (error != nullptr) {
      *error = makeError(nativeError);
    }
    return nil;
  }
  // Changing part mode may select a different slide inside the engine. Restore
  // the caller's selected slide before publishing any metadata or pixels.
  if (nfv_lok_document_set_part(_handle, static_cast<int32_t>(part), &nativeError) == 0) {
    if (error != nullptr) {
      *error = makeError(nativeError);
    }
    return nil;
  }
  NFVLODocumentInfo raw{};
  if (nfv_lok_document_get_info(_handle, &raw, &nativeError) == 0) {
    if (error != nullptr) {
      *error = makeError(nativeError);
    }
    return nil;
  }
  if (raw.current_part != part) {
    if (error != nullptr) {
      *error = [NSError errorWithDomain:NFVLibreOfficeErrorDomain
                                   code:NFVLibreOfficeErrorCodeRenderFailed
                               userInfo:@{NSLocalizedDescriptionKey : @"The selected slide could not be retained after mode selection."}];
    }
    return nil;
  }
  auto *result = [NFVLibreOfficeDocumentInfo new];
  result.kind = mapKind(raw.kind);
  result.partCount = raw.part_count;
  result.pageCount = raw.page_count;
  result.currentPart = raw.current_part;
  result.widthTwips = raw.width_twips;
  result.heightTwips = raw.height_twips;
  return result;
}

- (NSData *)search:(NSString *)query
          allTables:(BOOL)allTables
               error:(NSError **)error {
  std::scoped_lock lock(_handleMutex);
  if (_handle == nullptr) {
    return nil;
  }
  NFVLOError nativeError{};
  NFVLOSearchResultHandle *result = nfv_lok_document_search(
      _handle, query.UTF8String, allTables ? 1 : 0, &nativeError);
  if (result == nullptr) {
    if (error != nullptr) {
      *error = makeError(nativeError);
    }
    return nil;
  }
  const auto *bytes = nfv_lok_search_result_data(result);
  const auto size = nfv_lok_search_result_size(result);
  NSData *data = size == 0
      ? [NSData data]
      : [NSData dataWithBytes:bytes length:size];
  nfv_lok_search_result_destroy(result);
  return data;
}

- (BOOL)clearSearch:(NSError **)error {
  std::scoped_lock lock(_handleMutex);
  if (_handle == nullptr) {
    return NO;
  }
  NFVLOError nativeError{};
  if (nfv_lok_document_clear_search(_handle, &nativeError) == 0) {
    if (error != nullptr) {
      *error = makeError(nativeError);
    }
    return NO;
  }
  return YES;
}

- (NSData *)selectCellReference:(NSString *)reference
                      allowRange:(BOOL)allowRange
                           error:(NSError **)error {
  std::scoped_lock lock(_handleMutex);
  if (_handle == nullptr) {
    return nil;
  }
  NFVLOError nativeError{};
  NFVLOCellSelectionHandle *result = nfv_lok_document_select_cell_reference(
      _handle, reference.UTF8String, allowRange ? 1 : 0, &nativeError);
  if (result == nullptr) {
    if (error != nullptr) {
      *error = makeError(nativeError);
    }
    return nil;
  }
  const auto *bytes = nfv_lok_cell_selection_data(result);
  const auto size = nfv_lok_cell_selection_size(result);
  NSData *data = size == 0
      ? [NSData data]
      : [NSData dataWithBytes:bytes length:size];
  nfv_lok_cell_selection_destroy(result);
  return data;
}

- (NSData *)selectCellAtXTwips:(NSInteger)xTwips
                         yTwips:(NSInteger)yTwips
                          error:(NSError **)error {
  std::scoped_lock lock(_handleMutex);
  if (_handle == nullptr || xTwips < 0 || yTwips < 0 ||
      xTwips > INT32_MAX || yTwips > INT32_MAX) {
    return nil;
  }
  NFVLOError nativeError{};
  NFVLOCellSelectionHandle *result = nfv_lok_document_select_cell_at(
      _handle,
      static_cast<int32_t>(xTwips),
      static_cast<int32_t>(yTwips),
      &nativeError);
  if (result == nullptr) {
    if (error != nullptr) {
      *error = makeError(nativeError);
    }
    return nil;
  }
  const auto *bytes = nfv_lok_cell_selection_data(result);
  const auto size = nfv_lok_cell_selection_size(result);
  NSData *data = size == 0
      ? [NSData data]
      : [NSData dataWithBytes:bytes length:size];
  nfv_lok_cell_selection_destroy(result);
  return data;
}

- (NSData *)selectTextAtXTwips:(NSInteger)xTwips
                         yTwips:(NSInteger)yTwips
                          error:(NSError **)error {
  std::scoped_lock lock(_handleMutex);
  if (_handle == nullptr || xTwips < 0 || yTwips < 0 ||
      xTwips > INT32_MAX || yTwips > INT32_MAX) {
    return nil;
  }
  NFVLOError nativeError{};
  NFVLOTextSelectionHandle *result = nfv_lok_document_select_text_at(
      _handle,
      static_cast<int32_t>(xTwips),
      static_cast<int32_t>(yTwips),
      &nativeError);
  if (result == nullptr) {
    if (error != nullptr) {
      *error = makeError(nativeError);
    }
    return nil;
  }
  const auto *bytes = nfv_lok_text_selection_data(result);
  const auto size = nfv_lok_text_selection_size(result);
  NSData *data = size == 0
      ? [NSData data]
      : [NSData dataWithBytes:bytes length:size];
  nfv_lok_text_selection_destroy(result);
  return data;
}

- (NSString *)activateLinkAtXTwips:(NSInteger)xTwips
                            yTwips:(NSInteger)yTwips
                             error:(NSError **)error {
  std::scoped_lock lock(_handleMutex);
  if (_handle == nullptr || xTwips < 0 || yTwips < 0 ||
      xTwips > INT32_MAX || yTwips > INT32_MAX) {
    return nil;
  }
  char output[NFV_LOK_HYPERLINK_CAPACITY]{};
  NFVLOError nativeError{};
  if (nfv_lok_document_activate_link_at(
          _handle,
          static_cast<int32_t>(xTwips),
          static_cast<int32_t>(yTwips),
          output,
          sizeof(output),
          &nativeError) == 0) {
    if (error != nullptr) {
      *error = makeError(nativeError);
    }
    return nil;
  }
  return [[NSString alloc] initWithBytes:output
                                  length:std::strlen(output)
                                encoding:NSUTF8StringEncoding];
}

- (NFVLibreOfficePresentationQuery *)presentationPoint:(NSInteger)part
    notesMode:(BOOL)notesMode xTwips:(NSInteger)xTwips yTwips:(NSInteger)yTwips
    error:(NSError **)error {
  std::scoped_lock lock(_handleMutex);
  if (_handle == nullptr || part < 0 || part > INT32_MAX || xTwips < 0 || yTwips < 0
      || xTwips > INT32_MAX || yTwips > INT32_MAX) return nil;
  NFVLOPresentationQueryResult raw{};
  NFVLOError nativeError{};
  if (nfv_lok_document_presentation_point(_handle, static_cast<int32_t>(part), notesMode ? 1 : 0,
        static_cast<int32_t>(xTwips), static_cast<int32_t>(yTwips), &raw, &nativeError) == 0) {
    if (error) *error = makeError(nativeError);
    return nil;
  }
  return presentationResult(raw);
}

- (NFVLibreOfficePresentationQuery *)presentationNotes:(NSInteger)part
    currentPart:(NSInteger)currentPart notesMode:(BOOL)notesMode error:(NSError **)error {
  std::scoped_lock lock(_handleMutex);
  if (_handle == nullptr || part < 0 || part > INT32_MAX || currentPart < 0 || currentPart > INT32_MAX) return nil;
  NFVLOPresentationQueryResult raw{};
  NFVLOError nativeError{};
  if (nfv_lok_document_presentation_notes(_handle, static_cast<int32_t>(part), static_cast<int32_t>(currentPart),
        notesMode ? 1 : 0, &raw, &nativeError) == 0) {
    if (error) *error = makeError(nativeError);
    return nil;
  }
  return presentationResult(raw);
}

- (BOOL)clearSelection:(NSError **)error {
  std::scoped_lock lock(_handleMutex);
  if (_handle == nullptr) {
    return NO;
  }
  NFVLOError nativeError{};
  if (nfv_lok_document_clear_selection(_handle, &nativeError) == 0) {
    if (error != nullptr) {
      *error = makeError(nativeError);
    }
    return NO;
  }
  return YES;
}

- (UIImage *)renderPart:(NSInteger)part
              pixelWidth:(NSInteger)pixelWidth
             pixelHeight:(NSInteger)pixelHeight
                  xTwips:(NSInteger)xTwips
                  yTwips:(NSInteger)yTwips
              widthTwips:(NSInteger)widthTwips
             heightTwips:(NSInteger)heightTwips
                   error:(NSError **)error {
  std::scoped_lock lock(_handleMutex);
  const auto failImage = [&](NSString *message) -> UIImage * {
    if (error != nullptr) {
      *error = [NSError errorWithDomain:NFVLibreOfficeErrorDomain
                                  code:NFVLibreOfficeErrorCodeRenderFailed
                              userInfo:@{NSLocalizedDescriptionKey : message}];
    }
    return nil;
  };
  if (_handle == nullptr) {
    return failImage(@"The document renderer is closed.");
  }

  const NFVLOTileRequest request{
      static_cast<int32_t>(part),
      static_cast<int32_t>(pixelWidth),
      static_cast<int32_t>(pixelHeight),
      static_cast<int32_t>(xTwips),
      static_cast<int32_t>(yTwips),
      static_cast<int32_t>(widthTwips),
      static_cast<int32_t>(heightTwips),
  };
  NFVLOError nativeError{};
  NFVLODocumentInfo before{};
  if (!nfv_lok_document_get_info(_handle, &before, &nativeError)) {
    if (error) *error = makeError(nativeError);
    return nil;
  }
  const bool restorePart = before.kind == NFV_LOK_DOCUMENT_PRESENTATION && before.current_part != part;
  NFVLOTileHandle *tile = nfv_lok_document_render_tile(_handle, &request, &nativeError);
  const bool terminalRefusal = nativeError.code == NFV_LOK_ERROR_PREFLIGHT_SECURITY_LIMIT
      || nativeError.code == NFV_LOK_ERROR_PREFLIGHT_TIMEOUT || nativeError.code == NFV_LOK_ERROR_DECRYPTED_CELL_LIMIT;
  NFVLOError restoreError{};
  const bool restored = !restorePart || terminalRefusal
      || nfv_lok_document_set_part(_handle, before.current_part, &restoreError) != 0;
  if (tile == nullptr) {
    if (error != nullptr) {
      *error = makeError(nativeError);
    }
    return nil;
  }
  if (!restored) {
    nfv_lok_tile_destroy(tile);
    if (error) *error = makeError(restoreError);
    return nil;
  }

  const auto *bytes = nfv_lok_tile_data(tile);
  const auto byteCount = nfv_lok_tile_size(tile);
  const auto width = nfv_lok_tile_width(tile);
  const auto height = nfv_lok_tile_height(tile);
  if (bytes == nullptr || width <= 0 || height <= 0 ||
      width != pixelWidth || height != pixelHeight ||
      byteCount != static_cast<size_t>(width) * static_cast<size_t>(height) * 4U ||
      (nfv_lok_tile_pixel_format(tile) != NFV_LOK_PIXEL_RGBA8888 &&
       nfv_lok_tile_pixel_format(tile) != NFV_LOK_PIXEL_BGRA8888)) {
    nfv_lok_tile_destroy(tile);
    return failImage(@"The document renderer returned malformed tile storage.");
  }

  CGDataProviderRef provider = CGDataProviderCreateWithData(
      tile, bytes, byteCount, &releaseTile);
  if (provider == nullptr) {
    nfv_lok_tile_destroy(tile);
    return failImage(@"The document tile image could not be created.");
  }
  CGColorSpaceRef colorSpace = CGColorSpaceCreateDeviceRGB();
  if (colorSpace == nullptr) {
    CGDataProviderRelease(provider);
    return failImage(@"The document tile color space could not be created.");
  }
  const CGBitmapInfo bitmapInfo = nfv_lok_tile_pixel_format(tile) == NFV_LOK_PIXEL_RGBA8888
      ? static_cast<CGBitmapInfo>(
            static_cast<uint32_t>(kCGBitmapByteOrder32Big) |
            static_cast<uint32_t>(kCGImageAlphaPremultipliedLast))
      : static_cast<CGBitmapInfo>(
            static_cast<uint32_t>(kCGBitmapByteOrder32Little) |
            static_cast<uint32_t>(kCGImageAlphaPremultipliedFirst));
  CGImageRef image = CGImageCreate(
      width,
      height,
      8,
      32,
      static_cast<size_t>(width) * 4U,
      colorSpace,
      bitmapInfo,
      provider,
      nullptr,
      false,
      kCGRenderingIntentDefault);
  CGColorSpaceRelease(colorSpace);
  CGDataProviderRelease(provider);
  if (image == nullptr) {
    return failImage(@"The document tile image could not be created.");
  }
  UIImage *result = [UIImage imageWithCGImage:image];
  CGImageRelease(image);
  return result ?: failImage(@"The document tile image could not be assembled.");
}

- (void)close {
  std::scoped_lock lock(_handleMutex);
  if (_handle != nullptr) {
    nfv_lok_document_destroy(_handle);
    _handle = nullptr;
  }
  _engineOwner = nil;
}

@end

@implementation NFVLibreOfficeEngine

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
                       error:(NSError **)error {
  const parsing::OfficePreflightLimits limits{
      maxDecompressedSizeBytes,
      maxXMLDepth,
      maxRelationshipCount,
      maxSharedStringCount,
      maxStyleCount,
      maxFormulaCount,
      maxFormulaDepth,
      maxRowCount,
      maxColumnCount,
      maxPopulatedCellCount,
      maxEmbeddedObjectCount,
      maxDecodedImagePixels,
      maxProcessingTimeMilliseconds,
  };
  const auto result = parsing::preflightOfficeContainer(
      std::filesystem::path(fileURL.fileSystemRepresentation), limits);
  if (result.allowed()) {
    return YES;
  }
  NSInteger code = NFVLibreOfficeErrorCodePreflightSecurityLimit;
  if (result.code == parsing::OfficePreflightCode::corruptedContainer) {
    code = NFVLibreOfficeErrorCodePreflightCorrupted;
  } else if (result.code == parsing::OfficePreflightCode::processingTimeout) {
    code = NFVLibreOfficeErrorCodePreflightTimeout;
  } else if (result.code == parsing::OfficePreflightCode::worksheetDimensionLimit ||
             result.code == parsing::OfficePreflightCode::populatedCellLimit) {
    code = NFVLibreOfficeErrorCodePreflightCellLimit;
  }
  if (error != nullptr) {
    *error = [NSError
        errorWithDomain:NFVLibreOfficeErrorDomain
                   code:code
               userInfo:@{
                 NSLocalizedDescriptionKey : [NSString
                     stringWithUTF8String:parsing::officePreflightMessage(result.code)]
               }];
  }
  return NO;
}

+ (BOOL)isCompiled {
  return nfv_lok_is_compiled() != 0;
}

+ (NFVLibreOfficeEngineCreationResult *)createWithInstallPath:(NSString *)installPath
                                               userProfileURL:(NSURL *)userProfileURL
                                                 maxTileBytes:(NSUInteger)maxTileBytes {
  // LibreOffice bootstrap is deep native code. Isolate its one-time stack from
  // Swift and GCD worker frames while retaining stack protection on both sides
  // of the boundary. The bounded stack is reclaimed as soon as bootstrap ends.
  auto context = std::make_unique<EngineBootstrapContext>();
  context->installPath = [installPath copy];
  context->userProfileURL = [userProfileURL copy];
  context->maxTileBytes = maxTileBytes;

  pthread_attr_t attributes;
  const int attributeStatus = pthread_attr_init(&attributes);
  int bootstrapStatus = attributeStatus;
  if (bootstrapStatus == 0) {
    bootstrapStatus =
        pthread_attr_setstacksize(&attributes, kEngineBootstrapStackSizeBytes);
  }

  pthread_t thread{};
  if (bootstrapStatus == 0) {
    bootstrapStatus =
        pthread_create(&thread, &attributes, &bootstrapEngine, context.get());
  }
  if (attributeStatus == 0) {
    pthread_attr_destroy(&attributes);
  }

  NSError *error = nil;
  NFVLibreOfficeEngine *engine = nil;
  if (bootstrapStatus != 0) {
    error = bootstrapError(@"LibreOfficeKit bootstrap thread creation failed.");
  } else if (pthread_join(thread, nullptr) != 0) {
    // A successful pthread_create keeps using this heap context until its
    // entry point returns. Preserve it on the impossible-to-synchronize path
    // rather than risking a cross-thread use-after-free.
    context.release();
    error = bootstrapError(@"LibreOfficeKit bootstrap thread synchronization failed.");
  } else {
    engine = context->engine;
    error = context->error;
  }
  if (engine == nil && error == nil) {
    error = [NSError errorWithDomain:NFVLibreOfficeErrorDomain
                                code:NFVLibreOfficeErrorCodeEngineUnavailable
                            userInfo:@{
                              NSLocalizedDescriptionKey :
                                  @"LibreOfficeKit engine creation failed."
                            }];
  }

  auto *result = [NFVLibreOfficeEngineCreationResult new];
  result.engine = engine;
  result.errorCode = engine == nil
      ? static_cast<NFVLibreOfficeErrorCode>(error.code)
      : NFVLibreOfficeErrorCodeNone;
  result.errorMessage = error.localizedDescription ?: @"";
  return result;
}

- (instancetype)initWithInstallPath:(NSString *)installPath
                      userProfileURL:(NSURL *)userProfileURL
                        maxTileBytes:(NSUInteger)maxTileBytes
                               error:(NSError **)error {
  self = [super init];
  if (self == nil) {
    return nil;
  }

  if (!configureBootstrapEnvironment(installPath, userProfileURL, error)) {
    return nil;
  }

  // Copy Objective-C string storage before constructing the C configuration.
  // ARC may release values returned by chained property access at the end of
  // the full expression, which would otherwise leave dangling UTF-8 pointers
  // in `config` before nfv_lok_engine_create() consumes them.
  const std::string installPathStorage(installPath.fileSystemRepresentation);
  const std::string userProfileURLStorage(
      userProfileURL.absoluteString.UTF8String);
  const std::string temporaryDirectoryPathStorage(
      userProfileURL.URLByDeletingLastPathComponent.fileSystemRepresentation);

  NFVLOError nativeError{};
  const NFVLOEngineConfig config{
      .install_path = installPathStorage.c_str(),
      .user_profile_url = userProfileURLStorage.c_str(),
      .max_tile_bytes = maxTileBytes,
      .existing_office = nullptr,
      .owns_existing_office = 0,
      .temporary_directory_path = temporaryDirectoryPathStorage.c_str(),
      .max_source_bytes = 250U * 1024U * 1024U,
      .max_decryption_time_milliseconds = 120'000U,
  };
  // C++ initialization errors are contained by the bridge; Objective-C
  // exceptions need their own boundary before leaving this bootstrap thread.
  @try {
    _handle = nfv_lok_engine_create(&config, &nativeError);
  } @catch (NSException *exception) {
    (void)exception;
    if (error != nullptr) {
      *error = bootstrapError(
          @"LibreOfficeKit initialization raised an Objective-C exception.");
    }
    return nil;
  }
  if (_handle == nullptr) {
    if (error != nullptr) {
      *error = makeError(nativeError);
    }
    return nil;
  }
  return self;
}

- (void)dealloc {
  [self close];
}

- (NFVLibreOfficeDocument *)openFileURL:(NSURL *)fileURL
                            passwordData:(NSMutableData *)passwordData
                             hasPassword:(BOOL)hasPassword
                       maxWorksheetCount:(uint32_t)maxWorksheetCount
                              maxRowCount:(uint32_t)maxRowCount
                           maxColumnCount:(uint32_t)maxColumnCount
                    maxPopulatedCellCount:(uint64_t)maxPopulatedCellCount
                 maxDecompressedSizeBytes:(uint64_t)maxDecompressedSizeBytes
                    maxRelationshipCount:(uint32_t)maxRelationshipCount
           maxProcessingTimeMilliseconds:(uint32_t)maxProcessingTimeMilliseconds
                                   error:(NSError **)error {
  std::scoped_lock lock(_handleMutex);
  if (_handle == nullptr || !fileURL.isFileURL) {
    return nil;
  }

  NFVLOError nativeError{};
  const NFVLOOpenLimits limits{
      maxWorksheetCount,
      maxRowCount,
      maxColumnCount,
      maxPopulatedCellCount,
      maxDecompressedSizeBytes,
      maxRelationshipCount,
      maxProcessingTimeMilliseconds,
  };
  auto *document = nfv_lok_engine_open(
      _handle,
      fileURL.absoluteString.UTF8String,
      static_cast<const uint8_t *>(passwordData.bytes),
      passwordData.length,
      hasPassword ? 1 : 0,
      &limits,
      &nativeError);
  if (passwordData.length > 0) {
    [passwordData resetBytesInRange:NSMakeRange(0, passwordData.length)];
  }
  if (document == nullptr) {
    if (error != nullptr) {
      *error = makeError(nativeError);
    }
    return nil;
  }
  return [[NFVLibreOfficeDocument alloc] initWithHandle:document engine:self];
}

- (void)trimMemory {
  std::scoped_lock lock(_handleMutex);
  if (_handle != nullptr) {
    nfv_lok_engine_trim_memory(_handle);
  }
}

- (void)close {
  std::scoped_lock lock(_handleMutex);
  if (_handle != nullptr) {
    nfv_lok_engine_destroy(_handle);
    _handle = nullptr;
  }
}

@end
