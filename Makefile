BIN        := arriegua
MODULE     := github.com/edsonma/arriegua-cli
GO         := go
GOFLAGS    := -trimpath -ldflags="-s -w"
WEB_DIR    := web
DIST_DIR   := $(WEB_DIR)/dist

.PHONY: all build web clean test run install

all: build web

## Build the Go CLI binary
build:
	$(GO) build $(GOFLAGS) -o $(BIN) .

## Build the web frontend
web:
	cd $(WEB_DIR) && npm ci && npm run build

## Run Go tests
test:
	$(GO) test ./...

## Clean build artifacts
clean:
	rm -f $(BIN)
	rm -rf $(DIST_DIR)

## Install the CLI to $GOPATH/bin
install:
	$(GO) install $(GOFLAGS) .

## Run the CLI
run: build
	./$(BIN)

## Development: watch web changes
dev:
	cd $(WEB_DIR) && npm run dev

## Tidy Go dependencies
tidy:
	$(GO) mod tidy
