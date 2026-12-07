# Build context is the prepared runtime release directory, NOT the desktop tree.
# It contains core/, cli/ and release.json from pinned Linux source builds.
FROM node:22-bookworm-slim
# Build on Ubuntu 22.04 (glibc 2.35); Debian 12 provides glibc 2.36.
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates libssl3 libsqlite3-0 libgcc-s1 libstdc++6 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY runner.mjs service.mjs stream-usage.mjs token-stream.mjs ./
COPY release/ /opt/tomny-runtime/
RUN chmod 0555 /opt/tomny-runtime/core/tomny-core /opt/tomny-runtime/cli/tomny
ENV TOMNY_HEADLESS_BINARY_DIR=/opt/tomny-runtime
USER node
# Fail at image build if the release cannot start with the runtime user's libraries.
RUN /opt/tomny-runtime/core/tomny-core --version && /opt/tomny-runtime/cli/tomny --version
EXPOSE 8090
CMD ["node","service.mjs"]
