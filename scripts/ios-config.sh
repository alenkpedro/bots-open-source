#!/bin/sh
set -eu
cd "$(dirname "$0")/../BotiOS/Resources"
if [ ! -e supabase.json ]; then
    cp supabase.example.json supabase.json
fi
