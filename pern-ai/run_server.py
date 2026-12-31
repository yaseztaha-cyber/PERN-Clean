"""PERN pern-ai production launcher (Windows development reliability).

Root cause of the repeated uvicorn deaths on this host: the default
Windows ProactorEventLoopPolicy IOCP accept path raises
OSError 64 ("network name is no longer available") under sustained
rasterio/GDAL threadpool load (Python 3.14), killing the accept loop.
All pern-ai endpoints are synchronous CPU/IO work executed in FastAPI's
threadpool, so the Selector event loop is sufficient and avoids IOCP
accept entirely. GDAL limits bound memory/cache pressure from COG reads.

Usage: python run_server.py [--port 8013] [--host 127.0.0.1]
"""
import os

# Bound GDAL memory/cache before rasterio import in app modules.
os.environ.setdefault("GDAL_CACHEMAX", "64")
os.environ.setdefault("GDAL_DISABLE_READDIR_ON_OPEN", "EMPTY_DIR")
os.environ.setdefault("CPL_VSIL_CURL_CACHE_SIZE", "67108864")
os.environ.setdefault("GDAL_HTTP_MAX_RETRY", "3")
os.environ.setdefault("GDAL_HTTP_RETRY_DELAY", "2")

import asyncio
import sys

if sys.platform == "win32":
    try:
        asyncio.set_event_loop_policy(asyncio.WindowsSelectorEventLoopPolicy())
    except Exception:
        pass

import uvicorn  # noqa: E402


def selector_loop_factory():
    """Zero-arg loop factory for uvicorn (custom loop import string).

    Uvicorn passes custom factories straight to asyncio.Runner, which calls
    them with no arguments and expects a loop instance. Its built-in win32
    factory returns ProactorEventLoop (the OSError 64 accept failures);
    this returns a Selector loop instance instead.
    """
    return asyncio.SelectorEventLoop()


def main():
    port = int(os.environ.get("PERN_AI_PORT", "8013"))
    host = os.environ.get("PERN_AI_HOST", "127.0.0.1")
    for i, a in enumerate(sys.argv):
        if a == "--port" and i + 1 < len(sys.argv):
            port = int(sys.argv[i + 1])
        if a == "--host" and i + 1 < len(sys.argv):
            host = sys.argv[i + 1]
    uvicorn.run("app.main:app", host=host, port=port, loop="run_server:selector_loop_factory", http="h11", workers=1)


if __name__ == "__main__":
    main()
