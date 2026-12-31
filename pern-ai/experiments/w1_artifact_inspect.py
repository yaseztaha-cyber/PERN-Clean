import joblib, json
for p in ['models/forecast_artifact.joblib','models/forecast_multivariate.joblib']:
    a=joblib.load(p)
    print('==',p, list(a.keys()))
    if 'variables' in a:
        print(' version',a.get('version'),'build_ts',a.get('build_ts'),'config',a.get('config'))
        for v,r in a['variables'].items():
            print(f"  {v}: unit={r.get('unit')} dataset={r.get('dataset')} center={r.get('center')} n_sites={r.get('n_sites')} span={r.get('data_span')} horizons={sorted((r.get('horizons') or {}).keys())} unsupported={r.get('unsupported_horizons')} lim={r.get('limitations')}")
            for h,rec in (r.get('horizons') or {}).items():
                print(f"    h={h} center={rec.get('center')} rmse={rec.get('rmse')} mae={rec.get('mae')} mase={rec.get('mase')} cov={rec.get('coverage')} holdout={rec.get('holdout_coverage')} width={rec.get('interval_width')} n_cal={rec.get('n_cal')} n_ev={rec.get('n_ev')}")
    else:
        print(' version',a.get('version'),'build_ts',a.get('build_ts'),'n_sites',len(a.get('sites') or []),'horizons',sorted((a.get('horizons') or {}).keys()))
        for h,rec in (a.get('horizons') or {}).items():
            print(f"  h={h} rmse={rec.get('rmse')} cov={rec.get('coverage')} holdout={rec.get('holdout_coverage')} has_ensemble={'ensemble' in rec} has_mos={'mos' in rec} mos_blend={(rec.get('mos') or {}).get('blend_weights')}")
