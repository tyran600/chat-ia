#!/bin/sh
# Compile outils/Chat-IA.exe (Ubuntu : gcc-mingw-w64-x86-64).
set -e
cd "$(dirname "$0")"
x86_64-w64-mingw32-windres lanceur.rc -O coff -o /tmp/lanceur.res
x86_64-w64-mingw32-gcc -municode -mwindows -Os -s -Wall -finput-charset=UTF-8 lanceur.c /tmp/lanceur.res -o Chat-IA.exe -lole32 -luuid -lshell32
ls -l Chat-IA.exe
