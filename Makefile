run: ## one command: build container, run tests + benchmark (results/ is mounted back)
	docker build -t blitzmaker:1.0 .
	docker run --rm --user "$$(id -u):$$(id -g)" -v "$(CURDIR)/results:/app/results" blitzmaker:1.0

local: ## same thing without Docker (Node 22)
	node --test tests/*.test.js && node src/bench/run.js

test:
	node --test tests/*.test.js

bench:
	node src/bench/run.js

tune:
	node src/bench/tune.js

platform: ## full BidBlitz stack incl. the live Exchange page (http://localhost:3000/exchange)
	docker compose -f src/platform/docker-compose.yml up --build

.PHONY: run local test bench tune platform
