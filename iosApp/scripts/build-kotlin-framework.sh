#!/bin/sh

set -eu

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
PROJECT_ROOT=$(CDPATH= cd -- "$SCRIPT_DIR/../.." && pwd)

if [ ! -f "$PROJECT_ROOT/gradlew" ]; then
  echo "error: Could not find gradlew beside the iOS project."
  echo "error: Expected project root at $PROJECT_ROOT"
  exit 1
fi

cd "$PROJECT_ROOT"
chmod +x ./gradlew

echo "Building ComposeApp Kotlin framework from $PROJECT_ROOT"

GRADLE_LOG_DIR="${TEMP_DIR:-${TMPDIR:-/tmp}}"
GRADLE_LOG="$GRADLE_LOG_DIR/darul-ummah-gradle-build.log"

run_gradle_build() {
  ./gradlew \
    --no-daemon \
    --no-configuration-cache \
    --console=plain \
    --stacktrace \
    :composeApp:embedAndSignAppleFrameworkForXcode
}

set +e
run_gradle_build >"$GRADLE_LOG" 2>&1
GRADLE_STATUS=$?
set -e

cat "$GRADLE_LOG"

if [ "$GRADLE_STATUS" -eq 0 ]; then
  exit 0
fi

if grep -Fq "Gradle build daemon has been stopped: stop command received" "$GRADLE_LOG"; then
  echo "warning: The Gradle daemon was interrupted; retrying the Kotlin framework build once."
  run_gradle_build
  exit $?
fi

exit "$GRADLE_STATUS"
