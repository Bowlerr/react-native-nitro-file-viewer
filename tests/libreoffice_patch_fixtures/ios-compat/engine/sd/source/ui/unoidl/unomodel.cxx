#include <app.hrc>
#include <slideshow.hxx>

using namespace ::cppu;
using namespace ::com::sun::star;
using namespace ::sd;
{
    if (rCommand == u"VectorPrimitives" || rCommand == u"VectorRenderingGraphics"
        || rCommand == u"VectorRenderingFont" || rCommand == u"ExtractDocumentStructure"
        || rCommand == u"GetDesignTemplates" || rCommand == u"GetDesignTemplateDesigns")
        return true;
    return false;
}
void SdXImpressDocument::getCommandValues(::tools::JsonWriter& rJsonWriter,
                                          std::string_view rCommand)
{
    std::map<OUString, OUString> aMap
        = KitHelper::parseCommandParameters(OUString::fromUtf8(rCommand));

