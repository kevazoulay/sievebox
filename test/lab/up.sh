#!/bin/sh
# Starts the databases of the lab, with invented data only. No port is open and no folder of this machine is
# mounted. It uses the docker connection of your environment (DOCKER_HOST or the current context).
# The lab then runs the real clients inside these containers: deno task lab. To stop them: down.sh.
NET=sievebox-lab
here=$(cd "$(dirname "$0")" && pwd)
docker network inspect $NET >/dev/null 2>&1 || docker network create $NET >/dev/null || exit 1
is_up() { docker ps --format '{{.Names}}' | grep -qx "$NET-$1" && echo "$NET-$1: already up"; }
up() {
  name=$1; shift
  is_up "$name" && return
  docker run -d --rm --name "$NET-$name" --network $NET "$@" >/dev/null && echo "$NET-$name: started"
}
up postgres -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17.12-alpine
up mysql -e MYSQL_ALLOW_EMPTY_PASSWORD=yes mysql:8.4.13
up mariadb -e MARIADB_ALLOW_EMPTY_ROOT_PASSWORD=1 mariadb:11.4.14
up clickhouse -e CLICKHOUSE_SKIP_USER_SETUP=1 clickhouse/clickhouse-server:26.12.14.7
# Trino reads its list of databases when it starts: "pg" is the postgres of this lab, as a superuser.
is_up trino || {
  docker create --rm --name $NET-trino --network $NET trinodb/trino:484 >/dev/null &&
    docker cp "$here/pg.properties" $NET-trino:/etc/trino/catalog/pg.properties 2>/dev/null &&
    docker start $NET-trino >/dev/null && echo "$NET-trino: started"
}
# The image of clickhouse has no shell, so an attack that starts a program would fail there for a wrong
# reason. It gets the small shell of the postgres image.
arch=$(docker exec $NET-postgres uname -m)
docker exec $NET-postgres tar cC / bin/busybox bin/sh bin/touch "lib/ld-musl-$arch.so.1" |
  docker cp - $NET-clickhouse:/ 2>/dev/null
