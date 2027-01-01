#!/bin/sh
# Stops the databases of the lab. Each container is deleted when it stops, with its data.
for name in postgres mysql mariadb clickhouse trino; do docker stop "sievebox-lab-$name" 2>/dev/null; done
docker network rm sievebox-lab 2>/dev/null
