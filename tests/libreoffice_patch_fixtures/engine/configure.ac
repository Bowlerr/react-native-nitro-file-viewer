        AC_DEFINE(ENABLE_ZXING)
    fi
    AC_MSG_CHECKING([whether zxing::tosvg function is available])
    AC_LANG_PUSH([C++])
    save_CXXFLAGS=$CXXFLAGS
    CXXFLAGS="$CXXFLAGS $CXXFLAGS_CXX11 $ZXING_CFLAGS"
    AC_COMPILE_IFELSE([AC_LANG_SOURCE([
            #include <BitMatrix.h>
            #include <BitMatrixIO.h>
            int main(){
                ZXing::BitMatrix matrix(1, 1);
                matrix.set(0, 0, true);
                ZXing::ToSVG(matrix);
                return 0;
            }
        ])], [
            AC_DEFINE([HAVE_ZXING_TOSVG],[1])
            AC_MSG_RESULT([yes])
        ], [AC_MSG_RESULT([no])])
    CXXFLAGS=$save_CXXFLAGS
    AC_LANG_POP([C++])
    AC_SUBST(HAVE_ZXING_TOSVG)
fi
AC_SUBST(SYSTEM_ZXING)
