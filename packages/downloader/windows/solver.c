#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "quickjs.h"
#ifdef _WIN32
#include <fcntl.h>
#include <io.h>
#endif

static JSValue print(JSContext *c, JSValueConst self, int n, JSValueConst *v, int visible) {
    for (int i = 0; visible && i < n; i++) {
        size_t size;
        const char *s = JS_ToCStringLen(c, &size, v[i]);
        if (!s) return JS_EXCEPTION;
        if (i) fputc(' ', stdout);
        fwrite(s, 1, size, stdout);
        JS_FreeCString(c, s);
    }
    if (visible) fputc('\n', stdout);
    return JS_UNDEFINED;
}

int main(void) {
#ifdef _WIN32
    _setmode(_fileno(stdin), _O_BINARY);
    _setmode(_fileno(stdout), _O_BINARY);
#endif
    size_t size = 0, room = 1 << 22, got;
    char *source = malloc(room + 1);
    while (source && (got = fread(source + size, 1, room - size, stdin)) > 0) {
        size += got;
        if (size == room) source = realloc(source, (room *= 2) + 1);
    }
    if (!source) return 2;
    source[size] = 0;
    JSRuntime *r = JS_NewRuntime();
    JS_SetMaxStackSize(r, 24 << 20);
    JS_SetMemoryLimit(r, (size_t)2 << 30);
    JSContext *c = JS_NewContext(r);
    JSValue global = JS_GetGlobalObject(c), console = JS_NewObject(c);
    const char *shown[] = {"log", "info", "debug"}, *hidden[] = {"warn", "error"};
    for (int i = 0; i < 3; i++) JS_SetPropertyStr(c, console, shown[i], JS_NewCFunctionMagic(c, print, shown[i], 1, JS_CFUNC_generic_magic, 1));
    for (int i = 0; i < 2; i++) JS_SetPropertyStr(c, console, hidden[i], JS_NewCFunctionMagic(c, print, hidden[i], 1, JS_CFUNC_generic_magic, 0));
    JS_SetPropertyStr(c, global, "console", console);
    JSValue out = JS_Eval(c, source, size, "solver", JS_EVAL_TYPE_GLOBAL);
    int bad = JS_IsException(out);
    JSContext *job;
    while (!bad && JS_IsJobPending(r)) bad = JS_ExecutePendingJob(r, &job) < 0;
    if (bad) {
        JSValue e = JS_GetException(c);
        const char *s = JS_ToCString(c, e);
        fprintf(stderr, "%s", s ? s : "unknown error");
    }
    fflush(stdout);
    return bad;
}
