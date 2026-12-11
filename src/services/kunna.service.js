function getTimeRange() {
    const now = new Date();

    const year = now.getFullYear();
    const month = now.getMonth();
    let day = now.getDate();

    // Si es >= 23:00 predecimos mañana; si no, predecimos hoy
    if (now.getHours() >= 23) {
        day += 1;
    }

    const predictionDate = new Date(Date.UTC(year, month, day, 0, 0, 0, 0));
    const end = new Date(predictionDate);
    const start = new Date(end);
    start.setUTCDate(start.getUTCDate() - 3);

    return { start, end, predictionDate };
}

async function fetchKunna(timeStart, timeEnd) {
    const url = process.env.KUNNA_URL;

    const headers = {
        "Content-Type": "application/json",
        "x-token-open-api": process.env.TOKEN
    };

    const body = {
        time_range: {
            start: timeStart.toISOString(),
            end: timeEnd.toISOString()
        },
        aggregation: {
            operations: "sum",
            interval_minutes: 1440,
            group_by: "device_id"
        },
        filters: [
            { field: "device_id", values: [process.env.KUNNA_ALIAS] },
            { field: "magnitude", values: ["electricityfacility"] }
        ],
        export_format: "json"
    };

    const response = await fetch(url, {
        method: "POST",
        headers: headers,
        body: JSON.stringify(body)
    });

    if (!response.ok) {
        throw new Error(`KUNNA_BAD_STATUS:${response.status}`);
    }

    const json = await response.json();
    const records = json?.data?.records;

    if (!Array.isArray(records)) {
        throw new Error("KUNNA_INVALID_RESULT");
    }

    return json;
}

function processMeasurements(data) {
    // Extraer los registros de la respuesta.
    const records = data?.data?.records || [];

    // Transformar los registros.
    const measurements = records.map(record => ({
        timestamp: new Date(record.timestamp),
        consumption: record.value
    }));

    // Ordenar cronológicamente (del más reciente al más antiguo).
    measurements.sort((a, b) => b.timestamp - a.timestamp);

    // Validar que tenemos los tres días necesarios.
    if (measurements.length < 3) {
        throw new Error("KUNNA_INSUFFICIENT_DATA");
    }

    // Devolver las medidas procesadas.
    return measurements.slice(0, 3);
}

function buildFeatures(measurements, predictionDate) {
    const consumo_t = measurements[0].consumption;
    const consumo_t_1 = measurements[1].consumption;
    const consumo_t_2 = measurements[2].consumption;

    const hora = predictionDate.getUTCHours();
    // Convertir de JavaScript (Domingo=0) a Python/Pandas (Lunes=0)
    const dia_semana = (predictionDate.getUTCDay() + 6) % 7;
    // Convertir de JavaScript (0-11) a Python/Pandas (1-12)
    const mes = predictionDate.getUTCMonth() + 1;
    const dia_mes = predictionDate.getUTCDate();

    return [
        consumo_t,
        consumo_t_1,
        consumo_t_2,
        hora,
        dia_semana,
        mes,
        dia_mes
    ];
}

async function acquireSample() {
    // Obtener los datos desde KUNNA.
    const timeRange = getTimeRange();
    const data = await fetchKunna(timeRange.start, timeRange.end);

    // Procesar los datos recibidos.
    const measurements = processMeasurements(data);

    // Construir el vector de siete features.
    const features = buildFeatures(
        measurements,
        timeRange.predictionDate
    );

    console.log("Features generadas:", features);

    // Devolver la muestra completa para persistencia.
    return {
        source: "KUNNA",
        deviceId: process.env.KUNNA_ALIAS,
        magnitude: "electricityfacility",
        metric: "kWh",
        timeStart: timeRange.start,
        timeEnd: timeRange.end,
        predictionDate: timeRange.predictionDate,
        measurements: measurements,
        features: features,
        featureCount: features.length
    };
}

module.exports = {
    acquireSample
};
