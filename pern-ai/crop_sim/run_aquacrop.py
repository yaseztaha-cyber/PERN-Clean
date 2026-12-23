"""AquaCropOSPy runner: JSON on stdin -> JSON on stdout.

Input:  {weather: [{date, tmin, tmax, prec, eto}], soil_type, crop_name,
         planting_date: 'MM/DD', sim_start: 'YYYY/MM/DD', sim_end: 'YYYY/MM/DD'}
Output: {status: 'ok', engine_version, final_stats: [...], crop_growth: [...]}
        or {status: 'error', error: '...'}

Must run under a Python env with aquacrop + pandas 2.x (pandas 3.x silently
produces zero outputs with aquacrop 3.1.2; the caller selects the interpreter).
The full weather series must be passed (not subset to the sim window) and
run_model(till_termination=True) used, matching the upstream example.
Weather column order matters (MinTemp, MaxTemp, Precipitation, ReferenceET,
Date): the library reads some fields positionally.
"""
import json
import math
import sys
from importlib import metadata


def num(v):
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return f if math.isfinite(f) else None


def main():
    try:
        payload = json.load(sys.stdin)
    except Exception as e:
        print(json.dumps({'status': 'error', 'error': f'invalid JSON input: {e}'}))
        return

    try:
        import pandas as pd
        from aquacrop import AquaCropModel, Crop, Soil, InitialWaterContent

        w = payload['weather']
        df = pd.DataFrame({
            'MinTemp': [r['tmin'] for r in w],
            'MaxTemp': [r['tmax'] for r in w],
            'Precipitation': [r['prec'] for r in w],
            'ReferenceET': [r['eto'] for r in w],
            'Date': pd.to_datetime([r['date'] for r in w]),
        })
        model = AquaCropModel(
            sim_start_time=payload['sim_start'],
            sim_end_time=payload['sim_end'],
            weather_df=df,
            soil=Soil(soil_type=payload.get('soil_type') or 'SandyLoam'),
            crop=Crop(payload['crop_name'], planting_date=payload['planting_date']),
            initial_water_content=InitialWaterContent(value=['FC']),
        )
        model.run_model(till_termination=True)

        try:
            engine_version = metadata.version('aquacrop')
        except Exception:
            engine_version = 'unknown'

        final_stats = []
        fs = model.get_simulation_results()
        if hasattr(fs, 'to_dict'):
            for row in fs.to_dict('records'):
                final_stats.append({
                    'season': num(row.get('Season')),
                    'crop_type': row.get('crop Type'),
                    'harvest_date': str(row.get('Harvest Date (YYYY/MM/DD)')),
                    'dry_yield_t_ha': num(row.get('Dry yield (tonne/ha)')),
                    'fresh_yield_t_ha': num(row.get('Fresh yield (tonne/ha)')),
                    'yield_potential_t_ha': num(row.get('Yield potential (tonne/ha)')),
                    'seasonal_irrigation_mm': num(row.get('Seasonal irrigation (mm)')),
                })

        crop_growth = []
        cg = model.get_crop_growth()
        if hasattr(cg, 'to_dict'):
            for row in cg.to_dict('records'):
                dap = row.get('dap')
                if dap is None or float(dap) < 1:
                    continue
                crop_growth.append({
                    'dap': int(float(dap)),
                    'canopy_cover': num(row.get('canopy_cover')),
                    'biomass': num(row.get('biomass')),
                    'dry_yield': num(row.get('DryYield')),
                    'harvest_index': num(row.get('harvest_index')),
                })

        print(json.dumps({
            'status': 'ok',
            'engine_version': engine_version,
            'final_stats': final_stats,
            'crop_growth': crop_growth,
        }))
    except Exception as e:
        print(json.dumps({'status': 'error', 'error': f'{type(e).__name__}: {e}'}))


if __name__ == '__main__':
    main()
