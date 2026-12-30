"""Descarga las capas de A Coruña del almacén público de Overture Maps (S3).

Uso:  python fetch_overture.py DIRECTORIO_SALIDA
Los datos derivan de OpenStreetMap (ODbL) y CartoCiudad (direcciones).
"""
import os
import sys
import time

import pyarrow.compute as pc
import pyarrow.dataset as ds
import pyarrow.fs as fs
import pyarrow.parquet as pq

RELEASE = "2026-12-16.0"
WEST, SOUTH, EAST, NORTH = -8.47, 43.30, -8.36, 43.40
LAYERS = [
    ("transportation", "segment"),
    ("base", "infrastructure"),
    ("base", "land"),
    ("base", "water"),
    ("base", "land_use"),
    ("places", "place"),
    ("buildings", "building"),
    ("buildings", "building_part"),
    ("addresses", "address"),
    ("divisions", "division"),
]


def main(out: str) -> None:
    os.makedirs(out, exist_ok=True)
    options = dict(anonymous=True, region="us-west-2", connect_timeout=20, request_timeout=90)
    if os.environ.get("HTTPS_PROXY"):
        options["proxy_options"] = os.environ["HTTPS_PROXY"]
    if os.environ.get("SSL_CERT_FILE"):
        options["tls_ca_file_path"] = os.environ["SSL_CERT_FILE"]
    s3 = fs.S3FileSystem(**options)
    inside = (
        (pc.field("bbox", "xmin") < EAST)
        & (pc.field("bbox", "xmax") > WEST)
        & (pc.field("bbox", "ymin") < NORTH)
        & (pc.field("bbox", "ymax") > SOUTH)
    )
    for theme, kind in LAYERS:
        target = f"{out}/{kind}.parquet"
        if os.path.exists(target):
            continue
        start = time.time()
        data = ds.dataset(
            f"overturemaps-us-west-2/release/{RELEASE}/theme={theme}/type={kind}/",
            filesystem=s3,
            format="parquet",
        )
        table = data.to_table(filter=inside, use_threads=True, batch_readahead=16, fragment_readahead=16)
        pq.write_table(table, target)
        print(f"{kind}: {table.num_rows} filas en {time.time() - start:.0f}s", flush=True)


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "raw")
