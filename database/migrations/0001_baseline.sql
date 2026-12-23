--
-- PostgreSQL database dump
--

-- Dumped from database version 16.9
-- Dumped by pg_dump version 16.9

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: actuator_commands; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.actuator_commands (
    id integer NOT NULL,
    device_id character varying(100),
    actuator character varying(50),
    command character varying(10),
    params jsonb,
    user_id character varying(100),
    organization_id character varying(100) DEFAULT 'default'::character varying,
    "timestamp" bigint,
    created_at timestamp without time zone DEFAULT now()
);


--
-- Name: actuator_commands_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.actuator_commands_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: actuator_commands_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.actuator_commands_id_seq OWNED BY public.actuator_commands.id;


--
-- Name: advanced_alert_rules; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.advanced_alert_rules (
    id character varying(50) NOT NULL,
    name character varying(200) NOT NULL,
    conditions jsonb DEFAULT '[]'::jsonb NOT NULL,
    logic character varying(5) DEFAULT 'AND'::character varying,
    action jsonb DEFAULT '{}'::jsonb,
    cooldown_minutes integer DEFAULT 15,
    enabled boolean DEFAULT true,
    organization_id character varying(100) DEFAULT 'default'::character varying,
    created_at timestamp without time zone DEFAULT now()
);


--
-- Name: agri_annual_summaries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.agri_annual_summaries (
    id character varying(100) NOT NULL,
    field_id character varying(100),
    year integer NOT NULL,
    ndvi_mean numeric(10,6),
    ndvi_obs_count integer,
    ndvi_valid_coverage numeric(5,2),
    ndvi_slope numeric(10,6),
    seasons_count integer,
    harvest_yield_kg numeric(12,2),
    insights jsonb DEFAULT '[]'::jsonb,
    created_at timestamp without time zone DEFAULT now()
);


--
-- Name: agri_assessment_versions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.agri_assessment_versions (
    id character varying(100) NOT NULL,
    field_id character varying(100),
    version character varying(100) NOT NULL,
    status character varying(20) DEFAULT 'published'::character varying NOT NULL,
    input_evidence jsonb DEFAULT '{}'::jsonb,
    findings jsonb DEFAULT '[]'::jsonb,
    recommendations jsonb DEFAULT '[]'::jsonb,
    summary text,
    assessment_status character varying(30),
    confidence character varying(20),
    completeness integer,
    source_status jsonb DEFAULT '{}'::jsonb,
    generated_at timestamp without time zone DEFAULT now() NOT NULL,
    created_at timestamp without time zone DEFAULT now(),
    fingerprint character varying(64),
    assessment jsonb
);


--
-- Name: agri_crop_seasons; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.agri_crop_seasons (
    id character varying(100) NOT NULL,
    field_id character varying(100),
    crop_type character varying(100) NOT NULL,
    crop_variety character varying(100),
    planting_date date,
    expected_harvest_date date,
    actual_harvest_date date,
    harvest_yield_kg numeric(12,2),
    harvest_area_ha numeric(12,4),
    growth_stage character varying(50),
    notes text,
    created_at timestamp without time zone DEFAULT now(),
    updated_at timestamp without time zone DEFAULT now()
);


--
-- Name: agri_farms; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.agri_farms (
    id character varying(100) NOT NULL,
    name character varying(200) NOT NULL,
    owner_org character varying(100) DEFAULT 'default'::character varying,
    description text,
    created_at timestamp without time zone DEFAULT now(),
    updated_at timestamp without time zone DEFAULT now()
);


--
-- Name: agri_field_index_observations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.agri_field_index_observations (
    id character varying(100) NOT NULL,
    field_id character varying(100),
    acquisition_id character varying(100),
    index_type character varying(20) NOT NULL,
    mean_value numeric(10,6),
    median_value numeric(10,6),
    min_value numeric(10,6),
    max_value numeric(10,6),
    std_value numeric(10,6),
    valid_pixel_pct numeric(5,2),
    cloud_pixel_pct numeric(5,2),
    calculation_method character varying(100),
    spatial_resolution_m numeric(8,2),
    observed_at timestamp without time zone NOT NULL,
    created_at timestamp without time zone DEFAULT now(),
    metadata jsonb DEFAULT '{}'::jsonb,
    quality_status character varying(20)
);


--
-- Name: agri_field_sensor_assignments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.agri_field_sensor_assignments (
    id integer NOT NULL,
    field_id character varying(100) NOT NULL,
    device_id character varying(100) NOT NULL,
    assigned_at timestamp without time zone DEFAULT now() NOT NULL,
    unassigned_at timestamp without time zone,
    status character varying(20) DEFAULT 'active'::character varying,
    assigned_by character varying(100),
    installation_notes text,
    latitude numeric,
    longitude numeric,
    created_at timestamp without time zone DEFAULT now(),
    updated_at timestamp without time zone DEFAULT now()
);


--
-- Name: agri_field_sensor_assignments_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.agri_field_sensor_assignments_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: agri_field_sensor_assignments_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.agri_field_sensor_assignments_id_seq OWNED BY public.agri_field_sensor_assignments.id;


--
-- Name: agri_fields; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.agri_fields (
    id character varying(100) NOT NULL,
    farm_id character varying(100),
    name character varying(200) NOT NULL,
    boundary_geojson jsonb NOT NULL,
    area_hectares numeric(12,4),
    crop_type character varying(100),
    crop_variety character varying(100),
    soil_type character varying(100),
    irrigation_method character varying(50),
    water_source character varying(100),
    owner_org character varying(100) DEFAULT 'default'::character varying,
    metadata jsonb DEFAULT '{}'::jsonb,
    created_at timestamp without time zone DEFAULT now(),
    updated_at timestamp without time zone DEFAULT now()
);


--
-- Name: agri_forecast_runs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.agri_forecast_runs (
    id character varying(100) NOT NULL,
    field_id character varying(100),
    horizon character varying(20) NOT NULL,
    origin_at timestamp with time zone NOT NULL,
    model_version character varying(50),
    method character varying(50),
    created_at timestamp without time zone DEFAULT now()
);


--
-- Name: agri_forecast_values; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.agri_forecast_values (
    id character varying(100) NOT NULL,
    run_id character varying(100),
    target_time timestamp with time zone NOT NULL,
    horizon character varying(20),
    value numeric,
    lower_bound numeric,
    upper_bound numeric
);


--
-- Name: agri_management_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.agri_management_events (
    id character varying(100) NOT NULL,
    field_id character varying(100),
    event_type character varying(50) NOT NULL,
    event_date timestamp without time zone NOT NULL,
    quantity numeric(12,4),
    unit character varying(30),
    notes text,
    source character varying(50) DEFAULT 'manual'::character varying,
    created_by character varying(100),
    created_at timestamp without time zone DEFAULT now()
);


--
-- Name: agri_processing_jobs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.agri_processing_jobs (
    id character varying(100) NOT NULL,
    field_id character varying(100) NOT NULL,
    acquisition_id character varying(100),
    job_type character varying(50) DEFAULT 'sentinel2_ndvi'::character varying NOT NULL,
    processing_version character varying(50) DEFAULT 'sentinel2-ndvi/1.0'::character varying NOT NULL,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    max_attempts integer DEFAULT 3 NOT NULL,
    payload jsonb DEFAULT '{}'::jsonb,
    result_observation_id character varying(100),
    error text,
    next_attempt_at timestamp without time zone,
    started_at timestamp without time zone,
    finished_at timestamp without time zone,
    created_at timestamp without time zone DEFAULT now(),
    updated_at timestamp without time zone DEFAULT now()
);


--
-- Name: agri_satellite_acquisitions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.agri_satellite_acquisitions (
    id character varying(100) NOT NULL,
    provider character varying(50) NOT NULL,
    mission character varying(50) NOT NULL,
    collection character varying(100),
    product_id character varying(200) NOT NULL,
    processing_level character varying(20),
    acquisition_date timestamp without time zone NOT NULL,
    cloud_cover_pct numeric(5,2),
    spatial_resolution_m numeric(8,2),
    crs character varying(20),
    processing_version character varying(50),
    source_url text,
    quality_flags jsonb DEFAULT '[]'::jsonb,
    metadata jsonb DEFAULT '{}'::jsonb,
    retrieved_at timestamp without time zone DEFAULT now()
);


--
-- Name: agri_sim_daily; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.agri_sim_daily (
    id character varying(100) NOT NULL,
    run_id character varying(100),
    dap integer,
    sim_date date,
    canopy_cover numeric,
    biomass numeric,
    dry_yield numeric
);


--
-- Name: agri_sim_runs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.agri_sim_runs (
    id character varying(100) NOT NULL,
    field_id character varying(100),
    season_id character varying(100),
    engine character varying(50),
    engine_version character varying(50),
    scenario character varying(50),
    status character varying(30),
    inputs jsonb DEFAULT '{}'::jsonb,
    outputs jsonb DEFAULT '{}'::jsonb,
    created_at timestamp without time zone DEFAULT now()
);


--
-- Name: agri_wapor_observations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.agri_wapor_observations (
    id character varying(160) NOT NULL,
    field_id character varying(100) NOT NULL,
    mapset_code character varying(30) NOT NULL,
    product_variable character varying(20) NOT NULL,
    period_code character varying(100) NOT NULL,
    period_start date,
    period_end date,
    mean_value numeric(12,6),
    median_value numeric(12,6),
    min_value numeric(12,6),
    max_value numeric(12,6),
    std_value numeric(12,6),
    valid_pixel_pct numeric(6,2),
    valid_pixels integer,
    total_pixels integer,
    measure_unit character varying(40),
    resolution_m numeric(10,2),
    metadata jsonb DEFAULT '{}'::jsonb,
    ingested_at timestamp without time zone DEFAULT now()
);


--
-- Name: ai_conversations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ai_conversations (
    id character varying(100) NOT NULL,
    title character varying(200) DEFAULT 'New Chat'::character varying,
    user_id character varying(100) DEFAULT 'anonymous'::character varying,
    organization_id character varying(100) DEFAULT 'default'::character varying,
    model character varying(100),
    metadata jsonb DEFAULT '{}'::jsonb,
    created_at timestamp without time zone DEFAULT now(),
    updated_at timestamp without time zone DEFAULT now()
);


--
-- Name: ai_messages; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ai_messages (
    id integer NOT NULL,
    conversation_id character varying(100),
    role character varying(20) NOT NULL,
    content text NOT NULL,
    model character varying(100),
    tokens_used integer DEFAULT 0,
    metadata jsonb DEFAULT '{}'::jsonb,
    created_at timestamp without time zone DEFAULT now()
);


--
-- Name: ai_messages_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.ai_messages_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: ai_messages_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.ai_messages_id_seq OWNED BY public.ai_messages.id;


--
-- Name: alert_history; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.alert_history (
    id integer NOT NULL,
    alert_rule_id character varying(50),
    device_id character varying(100),
    sensor character varying(50),
    value numeric,
    severity character varying(20),
    message text,
    acknowledged boolean DEFAULT false,
    acknowledged_by character varying(100),
    acknowledged_at timestamp without time zone,
    triggered_at timestamp without time zone DEFAULT now()
);


--
-- Name: alert_history_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.alert_history_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: alert_history_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.alert_history_id_seq OWNED BY public.alert_history.id;


--
-- Name: alert_rules; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.alert_rules (
    id character varying(50) NOT NULL,
    name character varying(100),
    sensor character varying(50),
    operator character varying(5),
    threshold numeric,
    severity character varying(20) DEFAULT 'warning'::character varying,
    notification_channels jsonb DEFAULT '["ntfy"]'::jsonb,
    enabled boolean DEFAULT true,
    organization_id character varying(100) DEFAULT 'default'::character varying,
    created_at timestamp without time zone DEFAULT now()
);


--
-- Name: alert_thresholds; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.alert_thresholds (
    sensor character varying(50) NOT NULL,
    min numeric,
    max numeric,
    enabled boolean DEFAULT true
);


--
-- Name: alerts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.alerts (
    id integer NOT NULL,
    device_id character varying(100),
    sensor character varying(50),
    level character varying(20),
    title character varying(200),
    detail text,
    acknowledged boolean DEFAULT false,
    created_at timestamp without time zone DEFAULT now()
);


--
-- Name: alerts_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.alerts_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: alerts_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.alerts_id_seq OWNED BY public.alerts.id;


--
-- Name: audit_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.audit_logs (
    id integer NOT NULL,
    user_id character varying(100),
    action character varying(100),
    resource_type character varying(50),
    resource_id character varying(100),
    details jsonb DEFAULT '{}'::jsonb,
    ip_address character varying(45),
    created_at timestamp without time zone DEFAULT now()
);


--
-- Name: audit_logs_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.audit_logs_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: audit_logs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.audit_logs_id_seq OWNED BY public.audit_logs.id;


--
-- Name: automation_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.automation_logs (
    id integer NOT NULL,
    rule_id character varying(50),
    rule_name character varying(100),
    sensor character varying(50),
    value numeric,
    "timestamp" timestamp without time zone DEFAULT now()
);


--
-- Name: automation_logs_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.automation_logs_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: automation_logs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.automation_logs_id_seq OWNED BY public.automation_logs.id;


--
-- Name: automation_rules; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.automation_rules (
    id character varying(50) NOT NULL,
    name character varying(100),
    sensor character varying(50),
    operator character varying(5),
    threshold numeric,
    action text,
    enabled boolean DEFAULT true,
    organization_id character varying(100) DEFAULT 'default'::character varying,
    created_at timestamp without time zone DEFAULT now()
);


--
-- Name: calibration_experiments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.calibration_experiments (
    id character varying(100) NOT NULL,
    sensor_id character varying(200) NOT NULL,
    reference_instrument character varying(200) NOT NULL,
    org_id character varying(100) DEFAULT 'default'::character varying NOT NULL,
    calibration_type character varying(50) NOT NULL,
    environmental_conditions jsonb DEFAULT '{}'::jsonb,
    paired_observations jsonb DEFAULT '[]'::jsonb,
    candidate_models jsonb DEFAULT '[]'::jsonb,
    selected_model character varying(100),
    metrics jsonb DEFAULT '{}'::jsonb,
    uncertainty jsonb DEFAULT '{}'::jsonb,
    status character varying(30) DEFAULT 'created'::character varying,
    approved_by character varying(100),
    approved_at timestamp without time zone,
    calibration_version integer DEFAULT 1,
    created_at timestamp without time zone DEFAULT now(),
    updated_at timestamp without time zone DEFAULT now()
);


--
-- Name: compliance_frameworks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.compliance_frameworks (
    id integer NOT NULL,
    country character varying(100) NOT NULL,
    region character varying(100),
    authority character varying(200),
    framework_name character varying(200),
    pollutant character varying(50) NOT NULL,
    standard_value numeric(12,4),
    averaging_period character varying(50),
    effective_date date,
    created_at timestamp without time zone DEFAULT now()
);


--
-- Name: compliance_frameworks_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.compliance_frameworks_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: compliance_frameworks_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.compliance_frameworks_id_seq OWNED BY public.compliance_frameworks.id;


--
-- Name: data_quality_assessments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.data_quality_assessments (
    id character varying(100) NOT NULL,
    org_id character varying(100) DEFAULT 'default'::character varying NOT NULL,
    device_id character varying(100),
    sensor_id character varying(200),
    observation_id character varying(100),
    assessment_type character varying(50) NOT NULL,
    quality_status character varying(30) NOT NULL,
    issues jsonb DEFAULT '[]'::jsonb,
    metrics jsonb DEFAULT '{}'::jsonb,
    assessed_at timestamp without time zone DEFAULT now(),
    assessed_by character varying(100) DEFAULT 'system'::character varying
);


--
-- Name: data_retention_policies; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.data_retention_policies (
    id integer NOT NULL,
    organization_id character varying(100) DEFAULT 'default'::character varying,
    sensor character varying(50),
    retention_days integer DEFAULT 90,
    enabled boolean DEFAULT true
);


--
-- Name: data_retention_policies_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.data_retention_policies_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: data_retention_policies_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.data_retention_policies_id_seq OWNED BY public.data_retention_policies.id;


--
-- Name: demo_readings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.demo_readings (
    id integer NOT NULL,
    device_id character varying(100),
    "timestamp" bigint,
    sensors jsonb,
    provenance character varying(20) DEFAULT 'simulated'::character varying,
    source character varying(100) DEFAULT 'seed-demo'::character varying,
    created_at timestamp without time zone DEFAULT now()
);


--
-- Name: demo_readings_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.demo_readings_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: demo_readings_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.demo_readings_id_seq OWNED BY public.demo_readings.id;


--
-- Name: device_api_keys; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.device_api_keys (
    device_id character varying(100) NOT NULL,
    key_hash character varying(64),
    created_at timestamp without time zone DEFAULT now()
);


--
-- Name: device_health; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.device_health (
    id integer NOT NULL,
    device_id character varying(100),
    rssi integer,
    free_heap integer,
    uptime_seconds bigint,
    firmware_version character varying(50),
    ip_address character varying(45),
    wifi_channel integer,
    cpu_freq integer,
    actuators jsonb DEFAULT '{}'::jsonb,
    recorded_at timestamp without time zone DEFAULT now()
);


--
-- Name: device_health_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.device_health_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: device_health_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.device_health_id_seq OWNED BY public.device_health.id;


--
-- Name: device_metadata; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.device_metadata (
    device_id character varying(100) NOT NULL,
    firmware_version character varying(50),
    location_lat numeric,
    location_lng numeric,
    description text,
    tags jsonb DEFAULT '[]'::jsonb,
    config jsonb DEFAULT '{}'::jsonb,
    last_config_push timestamp without time zone,
    created_at timestamp without time zone DEFAULT now()
);


--
-- Name: device_readings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.device_readings (
    id integer NOT NULL,
    device_id character varying(100),
    sensors jsonb,
    recorded_at timestamp without time zone DEFAULT now(),
    provenance character varying(20) DEFAULT 'unknown'::character varying,
    source character varying(100) DEFAULT ''::character varying,
    source_type character varying(30) DEFAULT 'measured'::character varying,
    source_id character varying(100) DEFAULT ''::character varying,
    observed_at timestamp without time zone,
    latitude double precision,
    longitude double precision,
    location_id character varying(100),
    measurement_method character varying(50) DEFAULT 'direct'::character varying,
    calibration_id character varying(100),
    sequence_number bigint,
    raw_value jsonb,
    derived_from jsonb,
    metadata jsonb DEFAULT '{}'::jsonb
);


--
-- Name: device_readings_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.device_readings_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: device_readings_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.device_readings_id_seq OWNED BY public.device_readings.id;


--
-- Name: devices; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.devices (
    id character varying(100) NOT NULL,
    name character varying(150),
    type character varying(50),
    region character varying(100),
    status character varying(20) DEFAULT 'online'::character varying,
    last_seen timestamp without time zone DEFAULT now(),
    organization_id character varying(100) DEFAULT 'default'::character varying,
    status_reason character varying(160),
    stale_after_seconds integer DEFAULT 180,
    first_seen timestamp with time zone DEFAULT now(),
    last_message_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now(),
    source_type character varying(30) DEFAULT 'pern_owned'::character varying,
    installed_at timestamp without time zone DEFAULT now(),
    owner_org character varying(100) DEFAULT 'default'::character varying
);


--
-- Name: ehi_history; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ehi_history (
    id integer NOT NULL,
    device_id character varying(100),
    ehi numeric,
    category character varying(20),
    recorded_at timestamp without time zone DEFAULT now(),
    provenance character varying(20) DEFAULT 'derived'::character varying
);


--
-- Name: ehi_history_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.ehi_history_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: ehi_history_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.ehi_history_id_seq OWNED BY public.ehi_history.id;


--
-- Name: environmental_profiles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.environmental_profiles (
    user_id character varying(100) NOT NULL,
    org_id character varying(100) DEFAULT 'default'::character varying NOT NULL,
    preferred_language character varying(16) DEFAULT 'en'::character varying NOT NULL,
    units character varying(16) DEFAULT 'metric'::character varying NOT NULL,
    timezone character varying(64) DEFAULT 'UTC'::character varying NOT NULL,
    topics jsonb DEFAULT '[]'::jsonb NOT NULL,
    notification_preferences jsonb DEFAULT '{}'::jsonb NOT NULL,
    personalization_enabled boolean DEFAULT true NOT NULL,
    geolocation_consent boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: external_readings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.external_readings (
    id integer NOT NULL,
    source_type character varying(50) NOT NULL,
    source_id character varying(200),
    virtual_sensor_id integer,
    "timestamp" timestamp without time zone DEFAULT now(),
    parameters jsonb DEFAULT '{}'::jsonb,
    raw_response jsonb DEFAULT '{}'::jsonb,
    data_quality numeric(4,3) DEFAULT 0.5,
    provenance character varying(20) DEFAULT 'unknown'::character varying,
    latitude double precision,
    longitude double precision,
    geo_scope character varying(20) DEFAULT 'unknown'::character varying,
    station_id character varying(150),
    station_name character varying(200),
    observed_at timestamp without time zone,
    retrieved_at timestamp without time zone,
    time_precision character varying(10) DEFAULT 'unknown'::character varying,
    is_simulated boolean DEFAULT false
);


--
-- Name: external_readings_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.external_readings_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: external_readings_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.external_readings_id_seq OWNED BY public.external_readings.id;


--
-- Name: feature_vectors; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.feature_vectors (
    id bigint NOT NULL,
    feature_group text NOT NULL,
    latitude numeric(10,6) NOT NULL,
    longitude numeric(10,6) NOT NULL,
    ts timestamp with time zone NOT NULL,
    source_id text NOT NULL,
    snapshot text DEFAULT 'local'::text NOT NULL,
    features jsonb DEFAULT '{}'::jsonb NOT NULL,
    target jsonb,
    quality numeric(5,4) DEFAULT 0.5,
    provenance text[] DEFAULT '{}'::text[]
);


--
-- Name: feature_vectors_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.feature_vectors_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: feature_vectors_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.feature_vectors_id_seq OWNED BY public.feature_vectors.id;


--
-- Name: firmware_versions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.firmware_versions (
    id integer NOT NULL,
    device_type character varying(50),
    version character varying(50),
    changelog text,
    download_url text,
    released_at timestamp without time zone DEFAULT now()
);


--
-- Name: firmware_versions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.firmware_versions_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: firmware_versions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.firmware_versions_id_seq OWNED BY public.firmware_versions.id;


--
-- Name: global_api_keys; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.global_api_keys (
    id integer NOT NULL,
    name character varying(100) NOT NULL,
    email character varying(200),
    key_hash character varying(64) NOT NULL,
    tier character varying(20) DEFAULT 'free'::character varying,
    enabled boolean DEFAULT true,
    daily_requests integer DEFAULT 0,
    quota_per_day integer DEFAULT 1000,
    created_at timestamp without time zone DEFAULT now(),
    last_used_at timestamp without time zone
);


--
-- Name: global_api_keys_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.global_api_keys_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: global_api_keys_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.global_api_keys_id_seq OWNED BY public.global_api_keys.id;


--
-- Name: global_data_sources; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.global_data_sources (
    id integer NOT NULL,
    name character varying(200) NOT NULL,
    type character varying(50) NOT NULL,
    api_endpoint text,
    country character varying(100),
    active boolean DEFAULT true,
    last_fetch timestamp without time zone,
    confidence_weight numeric(4,3) DEFAULT 0.5,
    priority integer DEFAULT 5,
    created_at timestamp without time zone DEFAULT now()
);


--
-- Name: global_data_sources_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.global_data_sources_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: global_data_sources_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.global_data_sources_id_seq OWNED BY public.global_data_sources.id;


--
-- Name: model_registry; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.model_registry (
    id character varying(100) NOT NULL,
    org_id character varying(100) DEFAULT 'default'::character varying NOT NULL,
    model_type character varying(50) NOT NULL,
    target_variable character varying(100) NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    artifact_path character varying(500),
    training_dataset_hash character varying(128),
    metrics jsonb DEFAULT '{}'::jsonb,
    status character varying(30) DEFAULT 'candidate'::character varying,
    champion boolean DEFAULT false,
    approved_by character varying(100),
    approved_at timestamp without time zone,
    created_at timestamp without time zone DEFAULT now(),
    updated_at timestamp without time zone DEFAULT now()
);


--
-- Name: notification_preferences; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.notification_preferences (
    id integer NOT NULL,
    user_id character varying(100),
    channel character varying(20),
    alert_types jsonb DEFAULT '["critical", "warning"]'::jsonb,
    enabled boolean DEFAULT true
);


--
-- Name: notification_preferences_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.notification_preferences_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: notification_preferences_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.notification_preferences_id_seq OWNED BY public.notification_preferences.id;


--
-- Name: notification_subscriptions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.notification_subscriptions (
    id bigint NOT NULL,
    user_id character varying(100) NOT NULL,
    location_id bigint,
    name character varying(120),
    domains jsonb DEFAULT '["air"]'::jsonb NOT NULL,
    indicators jsonb DEFAULT '["pm25"]'::jsonb NOT NULL,
    thresholds jsonb DEFAULT '{}'::jsonb NOT NULL,
    min_severity character varying(20) DEFAULT 'warning'::character varying NOT NULL,
    frequency character varying(20) DEFAULT 'realtime'::character varying NOT NULL,
    quiet_hours jsonb DEFAULT '{}'::jsonb NOT NULL,
    channels jsonb DEFAULT '["in-app"]'::jsonb NOT NULL,
    cooldown_minutes integer DEFAULT 120 NOT NULL,
    persistence_minutes integer DEFAULT 0 NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: notification_subscriptions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.notification_subscriptions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: notification_subscriptions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.notification_subscriptions_id_seq OWNED BY public.notification_subscriptions.id;


--
-- Name: organizations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.organizations (
    id character varying(100) NOT NULL,
    name character varying(200),
    description text,
    owner_id character varying(100),
    settings jsonb DEFAULT '{}'::jsonb,
    created_at timestamp without time zone DEFAULT now(),
    logo_url text,
    primary_color text DEFAULT '#7c3aed'::text,
    company_name text DEFAULT ''::text
);


--
-- Name: plume_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.plume_events (
    id integer NOT NULL,
    source_lat numeric(10,6),
    source_lon numeric(10,6),
    pollutant character varying(50),
    concentration numeric(12,4),
    trajectory_path jsonb DEFAULT '[]'::jsonb,
    affected_regions jsonb DEFAULT '[]'::jsonb,
    detected_at timestamp without time zone DEFAULT now()
);


--
-- Name: plume_events_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.plume_events_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: plume_events_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.plume_events_id_seq OWNED BY public.plume_events.id;


--
-- Name: prediction_provenance; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.prediction_provenance (
    id bigint NOT NULL,
    request_id character varying(100),
    org_id character varying(100) DEFAULT 'default'::character varying,
    endpoint character varying(100) NOT NULL,
    model_id character varying(100),
    model_version character varying(100),
    model_artifact_sha256 character varying(64),
    target character varying(100),
    feature_group character varying(50),
    status character varying(20) NOT NULL,
    latency_ms integer,
    input jsonb,
    output jsonb,
    error text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: prediction_provenance_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.prediction_provenance_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: prediction_provenance_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.prediction_provenance_id_seq OWNED BY public.prediction_provenance.id;


--
-- Name: profile_concerns; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.profile_concerns (
    id bigint NOT NULL,
    user_id character varying(100) NOT NULL,
    location_id bigint,
    concern_type character varying(40) NOT NULL,
    label character varying(120),
    notes character varying(240),
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: profile_concerns_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.profile_concerns_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: profile_concerns_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.profile_concerns_id_seq OWNED BY public.profile_concerns.id;


--
-- Name: profile_locations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.profile_locations (
    id bigint NOT NULL,
    user_id character varying(100) NOT NULL,
    org_id character varying(100) DEFAULT 'default'::character varying NOT NULL,
    name character varying(100) NOT NULL,
    location_type character varying(30) DEFAULT 'other'::character varying NOT NULL,
    city character varying(120),
    area character varying(120),
    country character varying(80),
    address_approximate character varying(240),
    latitude numeric(10,6),
    longitude numeric(10,6),
    location_precision character varying(20) DEFAULT 'unknown'::character varying NOT NULL,
    radius_km numeric(6,2) DEFAULT 5 NOT NULL,
    is_primary boolean DEFAULT false NOT NULL,
    active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT profile_locations_lat_range CHECK (((latitude IS NULL) OR ((latitude >= ('-90'::integer)::numeric) AND (latitude <= (90)::numeric)))),
    CONSTRAINT profile_locations_lng_range CHECK (((longitude IS NULL) OR ((longitude >= ('-180'::integer)::numeric) AND (longitude <= (180)::numeric)))),
    CONSTRAINT profile_locations_radius_range CHECK (((radius_km >= 0.5) AND (radius_km <= (100)::numeric)))
);


--
-- Name: profile_locations_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.profile_locations_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: profile_locations_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.profile_locations_id_seq OWNED BY public.profile_locations.id;


--
-- Name: raw_ingest_messages; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.raw_ingest_messages (
    id bigint NOT NULL,
    transport character varying(20) NOT NULL,
    topic text,
    device_id character varying(100),
    message_id character varying(128),
    payload jsonb,
    payload_raw text,
    payload_sha256 character varying(64),
    event_ts timestamp with time zone,
    received_at timestamp with time zone DEFAULT now() NOT NULL,
    ingest_latency_ms integer,
    validation_status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    validation_errors jsonb DEFAULT '[]'::jsonb NOT NULL,
    quality_flags jsonb DEFAULT '[]'::jsonb NOT NULL,
    processed_reading_id bigint,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: raw_ingest_messages_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.raw_ingest_messages_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: raw_ingest_messages_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.raw_ingest_messages_id_seq OWNED BY public.raw_ingest_messages.id;


--
-- Name: research_experiments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.research_experiments (
    id character varying(100) NOT NULL,
    org_id character varying(100) DEFAULT 'default'::character varying NOT NULL,
    title character varying(300) NOT NULL,
    research_question text,
    hypothesis text,
    task_type character varying(50) NOT NULL,
    target_variable character varying(100),
    dataset_version character varying(100),
    dataset_hash character varying(128),
    input_features jsonb DEFAULT '[]'::jsonb,
    candidate_models jsonb DEFAULT '[]'::jsonb,
    baselines jsonb DEFAULT '[]'::jsonb,
    validation_protocol character varying(50) DEFAULT 'chronological'::character varying,
    random_seeds jsonb DEFAULT '[]'::jsonb,
    metrics jsonb DEFAULT '{}'::jsonb,
    uncertainty_analysis jsonb DEFAULT '{}'::jsonb,
    results jsonb DEFAULT '{}'::jsonb,
    limitations text,
    reproducibility_info jsonb DEFAULT '{}'::jsonb,
    status character varying(30) DEFAULT 'created'::character varying,
    created_by character varying(100),
    approved_by character varying(100),
    approved_at timestamp without time zone,
    created_at timestamp without time zone DEFAULT now(),
    updated_at timestamp without time zone DEFAULT now(),
    is_published boolean DEFAULT false,
    published_at timestamp with time zone
);


--
-- Name: schema_migrations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.schema_migrations (
    version character varying(100) NOT NULL,
    description text,
    applied_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: sensor_confidence_scores; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sensor_confidence_scores (
    sensor_id character varying(200) NOT NULL,
    source_type character varying(50) NOT NULL,
    overall_score numeric(4,3) DEFAULT 0.5,
    freshness_score numeric(4,3) DEFAULT 0.5,
    spatial_consistency numeric(4,3) DEFAULT 0.5,
    calibration_status character varying(50) DEFAULT 'unknown'::character varying,
    last_evaluated_at timestamp without time zone
);


--
-- Name: sensor_definitions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sensor_definitions (
    sensor_key character varying(50) NOT NULL,
    display_name character varying(100) NOT NULL,
    unit character varying(30) DEFAULT ''::character varying NOT NULL,
    min_value numeric,
    max_value numeric,
    aliases text[] DEFAULT '{}'::text[] NOT NULL,
    description text,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: sensor_health_records; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sensor_health_records (
    id character varying(100) NOT NULL,
    sensor_id character varying(200) NOT NULL,
    org_id character varying(100) DEFAULT 'default'::character varying NOT NULL,
    health_status character varying(30) NOT NULL,
    data_availability numeric(5,4) DEFAULT 0,
    missing_ratio numeric(5,4) DEFAULT 0,
    noise_level numeric(8,4),
    drift_indicator numeric(8,4),
    calibration_age_days integer,
    communication_stability numeric(5,4) DEFAULT 1,
    assessment_details jsonb DEFAULT '{}'::jsonb,
    assessed_at timestamp without time zone DEFAULT now()
);


--
-- Name: sensor_readings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sensor_readings (
    id integer NOT NULL,
    device_id character varying(100),
    "timestamp" bigint,
    sensors jsonb,
    created_at timestamp without time zone DEFAULT now(),
    provenance character varying(20) DEFAULT 'unknown'::character varying,
    source character varying(100) DEFAULT ''::character varying,
    timestamp_corrected boolean DEFAULT false,
    quality_status character varying(30) DEFAULT 'unknown'::character varying,
    quality_flags jsonb DEFAULT '[]'::jsonb,
    validation_version character varying(40) DEFAULT 'pern-dq-1.0'::character varying,
    source_type character varying(20) DEFAULT 'physical'::character varying,
    data_quality numeric(4,3),
    event_ts timestamp with time zone,
    received_at timestamp with time zone,
    message_id character varying(128),
    raw_message_id bigint,
    ingest_latency_ms integer,
    late boolean DEFAULT false NOT NULL,
    duplicate_of bigint,
    organization_id character varying(100) DEFAULT 'default'::character varying,
    sensor_units jsonb DEFAULT '{}'::jsonb NOT NULL,
    device_ts_ms bigint,
    source_id character varying(100) DEFAULT ''::character varying,
    observed_at timestamp without time zone,
    latitude double precision,
    longitude double precision,
    location_id character varying(100),
    measurement_method character varying(50) DEFAULT 'direct'::character varying,
    calibration_id character varying(100),
    sequence_number bigint,
    raw_value jsonb,
    derived_from jsonb,
    metadata jsonb DEFAULT '{}'::jsonb
);


--
-- Name: sensor_readings_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.sensor_readings_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: sensor_readings_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.sensor_readings_id_seq OWNED BY public.sensor_readings.id;


--
-- Name: sessions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sessions (
    id text NOT NULL,
    user_id text NOT NULL,
    user_agent text DEFAULT ''::text,
    ip text DEFAULT ''::text,
    created_at timestamp with time zone DEFAULT now(),
    last_active_at timestamp with time zone DEFAULT now(),
    revoked boolean DEFAULT false
);


--
-- Name: shared_dashboards; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.shared_dashboards (
    id character varying(50) NOT NULL,
    name character varying(200) NOT NULL,
    description text DEFAULT ''::text,
    layout jsonb DEFAULT '{}'::jsonb,
    user_id character varying(100) NOT NULL,
    organization_id character varying(100) DEFAULT 'default'::character varying,
    is_public boolean DEFAULT false,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: support_tickets; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.support_tickets (
    id character varying(50) NOT NULL,
    name character varying(200),
    email character varying(200),
    subject character varying(300),
    message text,
    priority character varying(20) DEFAULT 'medium'::character varying,
    status character varying(20) DEFAULT 'open'::character varying,
    created_at timestamp without time zone DEFAULT now()
);


--
-- Name: team_members; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.team_members (
    id integer NOT NULL,
    organization_id character varying(100),
    user_id character varying(100),
    name character varying(200),
    email character varying(200),
    role character varying(20) DEFAULT 'operator'::character varying,
    joined_at timestamp without time zone DEFAULT now()
);


--
-- Name: team_members_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.team_members_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: team_members_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.team_members_id_seq OWNED BY public.team_members.id;


--
-- Name: user_notifications; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_notifications (
    id bigint NOT NULL,
    user_id character varying(100) NOT NULL,
    org_id character varying(100) DEFAULT 'default'::character varying NOT NULL,
    subscription_id bigint,
    location_id bigint,
    title character varying(200) NOT NULL,
    body text NOT NULL,
    explanation text,
    severity character varying(20) DEFAULT 'warning'::character varying NOT NULL,
    domain character varying(30),
    indicator character varying(50),
    value numeric,
    unit character varying(30),
    threshold numeric,
    source character varying(160),
    station_name character varying(160),
    distance_km numeric(8,2),
    event_ts timestamp with time zone,
    quality_status character varying(30),
    evidence jsonb DEFAULT '{}'::jsonb NOT NULL,
    recommended_actions jsonb DEFAULT '[]'::jsonb NOT NULL,
    dedupe_key character varying(200) NOT NULL,
    status character varying(20) DEFAULT 'unread'::character varying NOT NULL,
    delivered_channels jsonb DEFAULT '[]'::jsonb NOT NULL,
    delivery_status jsonb DEFAULT '[]'::jsonb NOT NULL,
    acknowledged_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: user_notifications_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.user_notifications_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: user_notifications_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.user_notifications_id_seq OWNED BY public.user_notifications.id;


--
-- Name: users; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.users (
    id character varying(100) NOT NULL,
    email character varying(200),
    name character varying(200),
    role character varying(20) DEFAULT 'viewer'::character varying,
    organization_id character varying(100) DEFAULT 'default'::character varying,
    last_login timestamp without time zone,
    created_at timestamp without time zone DEFAULT now(),
    password_hash character varying(200),
    email_verified boolean DEFAULT false,
    verification_token character varying(200),
    reset_token character varying(200),
    reset_token_expires timestamp without time zone,
    two_factor_secret text,
    two_factor_enabled boolean DEFAULT false
);


--
-- Name: virtual_sensor_research; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.virtual_sensor_research (
    id character varying(100) NOT NULL,
    org_id character varying(100) DEFAULT 'default'::character varying NOT NULL,
    target_variable character varying(100) NOT NULL,
    sensor_type character varying(20) NOT NULL,
    formula text,
    input_features jsonb DEFAULT '[]'::jsonb,
    model_id character varying(100),
    uncertainty_method character varying(50),
    validation_status character varying(30) DEFAULT 'unvalidated'::character varying,
    provenance character varying(30) NOT NULL,
    created_at timestamp without time zone DEFAULT now(),
    updated_at timestamp without time zone DEFAULT now()
);


--
-- Name: virtual_sensors; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.virtual_sensors (
    id integer NOT NULL,
    source_type character varying(50) NOT NULL,
    latitude numeric(10,6),
    longitude numeric(10,6),
    grid_cell character varying(20),
    parameters text[] DEFAULT '{}'::text[],
    source_id character varying(200),
    organization_id character varying(100) DEFAULT 'default'::character varying,
    last_reading_at timestamp without time zone,
    created_at timestamp without time zone DEFAULT now()
);


--
-- Name: virtual_sensors_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.virtual_sensors_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: virtual_sensors_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.virtual_sensors_id_seq OWNED BY public.virtual_sensors.id;


--
-- Name: wind_trajectories; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.wind_trajectories (
    id integer NOT NULL,
    latitude numeric(10,6),
    longitude numeric(10,6),
    altitude integer,
    wind_speed numeric(8,3),
    wind_direction numeric(8,3),
    forecast_horizon integer,
    forecasted_at timestamp without time zone,
    created_at timestamp without time zone DEFAULT now()
);


--
-- Name: wind_trajectories_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.wind_trajectories_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: wind_trajectories_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.wind_trajectories_id_seq OWNED BY public.wind_trajectories.id;


--
-- Name: actuator_commands id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.actuator_commands ALTER COLUMN id SET DEFAULT nextval('public.actuator_commands_id_seq'::regclass);


--
-- Name: agri_field_sensor_assignments id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agri_field_sensor_assignments ALTER COLUMN id SET DEFAULT nextval('public.agri_field_sensor_assignments_id_seq'::regclass);


--
-- Name: ai_messages id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ai_messages ALTER COLUMN id SET DEFAULT nextval('public.ai_messages_id_seq'::regclass);


--
-- Name: alert_history id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.alert_history ALTER COLUMN id SET DEFAULT nextval('public.alert_history_id_seq'::regclass);


--
-- Name: alerts id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.alerts ALTER COLUMN id SET DEFAULT nextval('public.alerts_id_seq'::regclass);


--
-- Name: audit_logs id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_logs ALTER COLUMN id SET DEFAULT nextval('public.audit_logs_id_seq'::regclass);


--
-- Name: automation_logs id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.automation_logs ALTER COLUMN id SET DEFAULT nextval('public.automation_logs_id_seq'::regclass);


--
-- Name: compliance_frameworks id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_frameworks ALTER COLUMN id SET DEFAULT nextval('public.compliance_frameworks_id_seq'::regclass);


--
-- Name: data_retention_policies id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.data_retention_policies ALTER COLUMN id SET DEFAULT nextval('public.data_retention_policies_id_seq'::regclass);


--
-- Name: demo_readings id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.demo_readings ALTER COLUMN id SET DEFAULT nextval('public.demo_readings_id_seq'::regclass);


--
-- Name: device_health id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.device_health ALTER COLUMN id SET DEFAULT nextval('public.device_health_id_seq'::regclass);


--
-- Name: device_readings id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.device_readings ALTER COLUMN id SET DEFAULT nextval('public.device_readings_id_seq'::regclass);


--
-- Name: ehi_history id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ehi_history ALTER COLUMN id SET DEFAULT nextval('public.ehi_history_id_seq'::regclass);


--
-- Name: external_readings id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.external_readings ALTER COLUMN id SET DEFAULT nextval('public.external_readings_id_seq'::regclass);


--
-- Name: feature_vectors id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.feature_vectors ALTER COLUMN id SET DEFAULT nextval('public.feature_vectors_id_seq'::regclass);


--
-- Name: firmware_versions id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.firmware_versions ALTER COLUMN id SET DEFAULT nextval('public.firmware_versions_id_seq'::regclass);


--
-- Name: global_api_keys id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.global_api_keys ALTER COLUMN id SET DEFAULT nextval('public.global_api_keys_id_seq'::regclass);


--
-- Name: global_data_sources id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.global_data_sources ALTER COLUMN id SET DEFAULT nextval('public.global_data_sources_id_seq'::regclass);


--
-- Name: notification_preferences id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notification_preferences ALTER COLUMN id SET DEFAULT nextval('public.notification_preferences_id_seq'::regclass);


--
-- Name: notification_subscriptions id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notification_subscriptions ALTER COLUMN id SET DEFAULT nextval('public.notification_subscriptions_id_seq'::regclass);


--
-- Name: plume_events id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.plume_events ALTER COLUMN id SET DEFAULT nextval('public.plume_events_id_seq'::regclass);


--
-- Name: prediction_provenance id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.prediction_provenance ALTER COLUMN id SET DEFAULT nextval('public.prediction_provenance_id_seq'::regclass);


--
-- Name: profile_concerns id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profile_concerns ALTER COLUMN id SET DEFAULT nextval('public.profile_concerns_id_seq'::regclass);


--
-- Name: profile_locations id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profile_locations ALTER COLUMN id SET DEFAULT nextval('public.profile_locations_id_seq'::regclass);


--
-- Name: raw_ingest_messages id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.raw_ingest_messages ALTER COLUMN id SET DEFAULT nextval('public.raw_ingest_messages_id_seq'::regclass);


--
-- Name: sensor_readings id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sensor_readings ALTER COLUMN id SET DEFAULT nextval('public.sensor_readings_id_seq'::regclass);


--
-- Name: team_members id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_members ALTER COLUMN id SET DEFAULT nextval('public.team_members_id_seq'::regclass);


--
-- Name: user_notifications id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_notifications ALTER COLUMN id SET DEFAULT nextval('public.user_notifications_id_seq'::regclass);


--
-- Name: virtual_sensors id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.virtual_sensors ALTER COLUMN id SET DEFAULT nextval('public.virtual_sensors_id_seq'::regclass);


--
-- Name: wind_trajectories id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.wind_trajectories ALTER COLUMN id SET DEFAULT nextval('public.wind_trajectories_id_seq'::regclass);


--
-- Name: actuator_commands actuator_commands_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.actuator_commands
    ADD CONSTRAINT actuator_commands_pkey PRIMARY KEY (id);


--
-- Name: advanced_alert_rules advanced_alert_rules_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.advanced_alert_rules
    ADD CONSTRAINT advanced_alert_rules_pkey PRIMARY KEY (id);


--
-- Name: agri_annual_summaries agri_annual_summaries_field_id_year_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agri_annual_summaries
    ADD CONSTRAINT agri_annual_summaries_field_id_year_key UNIQUE (field_id, year);


--
-- Name: agri_annual_summaries agri_annual_summaries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agri_annual_summaries
    ADD CONSTRAINT agri_annual_summaries_pkey PRIMARY KEY (id);


--
-- Name: agri_assessment_versions agri_assessment_versions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agri_assessment_versions
    ADD CONSTRAINT agri_assessment_versions_pkey PRIMARY KEY (id);


--
-- Name: agri_crop_seasons agri_crop_seasons_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agri_crop_seasons
    ADD CONSTRAINT agri_crop_seasons_pkey PRIMARY KEY (id);


--
-- Name: agri_farms agri_farms_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agri_farms
    ADD CONSTRAINT agri_farms_pkey PRIMARY KEY (id);


--
-- Name: agri_field_index_observations agri_field_index_observations_field_id_acquisition_id_index_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agri_field_index_observations
    ADD CONSTRAINT agri_field_index_observations_field_id_acquisition_id_index_key UNIQUE (field_id, acquisition_id, index_type);


--
-- Name: agri_field_index_observations agri_field_index_observations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agri_field_index_observations
    ADD CONSTRAINT agri_field_index_observations_pkey PRIMARY KEY (id);


--
-- Name: agri_field_sensor_assignments agri_field_sensor_assignments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agri_field_sensor_assignments
    ADD CONSTRAINT agri_field_sensor_assignments_pkey PRIMARY KEY (id);


--
-- Name: agri_fields agri_fields_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agri_fields
    ADD CONSTRAINT agri_fields_pkey PRIMARY KEY (id);


--
-- Name: agri_forecast_runs agri_forecast_runs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agri_forecast_runs
    ADD CONSTRAINT agri_forecast_runs_pkey PRIMARY KEY (id);


--
-- Name: agri_forecast_values agri_forecast_values_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agri_forecast_values
    ADD CONSTRAINT agri_forecast_values_pkey PRIMARY KEY (id);


--
-- Name: agri_management_events agri_management_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agri_management_events
    ADD CONSTRAINT agri_management_events_pkey PRIMARY KEY (id);


--
-- Name: agri_processing_jobs agri_processing_jobs_field_id_acquisition_id_job_type_proce_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agri_processing_jobs
    ADD CONSTRAINT agri_processing_jobs_field_id_acquisition_id_job_type_proce_key UNIQUE (field_id, acquisition_id, job_type, processing_version);


--
-- Name: agri_processing_jobs agri_processing_jobs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agri_processing_jobs
    ADD CONSTRAINT agri_processing_jobs_pkey PRIMARY KEY (id);


--
-- Name: agri_satellite_acquisitions agri_satellite_acquisitions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agri_satellite_acquisitions
    ADD CONSTRAINT agri_satellite_acquisitions_pkey PRIMARY KEY (id);


--
-- Name: agri_satellite_acquisitions agri_satellite_acquisitions_provider_product_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agri_satellite_acquisitions
    ADD CONSTRAINT agri_satellite_acquisitions_provider_product_id_key UNIQUE (provider, product_id);


--
-- Name: agri_sim_daily agri_sim_daily_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agri_sim_daily
    ADD CONSTRAINT agri_sim_daily_pkey PRIMARY KEY (id);


--
-- Name: agri_sim_runs agri_sim_runs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agri_sim_runs
    ADD CONSTRAINT agri_sim_runs_pkey PRIMARY KEY (id);


--
-- Name: agri_wapor_observations agri_wapor_observations_field_id_mapset_code_period_code_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agri_wapor_observations
    ADD CONSTRAINT agri_wapor_observations_field_id_mapset_code_period_code_key UNIQUE (field_id, mapset_code, period_code);


--
-- Name: agri_wapor_observations agri_wapor_observations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agri_wapor_observations
    ADD CONSTRAINT agri_wapor_observations_pkey PRIMARY KEY (id);


--
-- Name: ai_conversations ai_conversations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ai_conversations
    ADD CONSTRAINT ai_conversations_pkey PRIMARY KEY (id);


--
-- Name: ai_messages ai_messages_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ai_messages
    ADD CONSTRAINT ai_messages_pkey PRIMARY KEY (id);


--
-- Name: alert_history alert_history_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.alert_history
    ADD CONSTRAINT alert_history_pkey PRIMARY KEY (id);


--
-- Name: alert_rules alert_rules_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.alert_rules
    ADD CONSTRAINT alert_rules_pkey PRIMARY KEY (id);


--
-- Name: alert_thresholds alert_thresholds_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.alert_thresholds
    ADD CONSTRAINT alert_thresholds_pkey PRIMARY KEY (sensor);


--
-- Name: alerts alerts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.alerts
    ADD CONSTRAINT alerts_pkey PRIMARY KEY (id);


--
-- Name: audit_logs audit_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_logs
    ADD CONSTRAINT audit_logs_pkey PRIMARY KEY (id);


--
-- Name: automation_logs automation_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.automation_logs
    ADD CONSTRAINT automation_logs_pkey PRIMARY KEY (id);


--
-- Name: automation_rules automation_rules_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.automation_rules
    ADD CONSTRAINT automation_rules_pkey PRIMARY KEY (id);


--
-- Name: calibration_experiments calibration_experiments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.calibration_experiments
    ADD CONSTRAINT calibration_experiments_pkey PRIMARY KEY (id);


--
-- Name: compliance_frameworks compliance_frameworks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_frameworks
    ADD CONSTRAINT compliance_frameworks_pkey PRIMARY KEY (id);


--
-- Name: data_quality_assessments data_quality_assessments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.data_quality_assessments
    ADD CONSTRAINT data_quality_assessments_pkey PRIMARY KEY (id);


--
-- Name: data_retention_policies data_retention_policies_organization_id_sensor_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.data_retention_policies
    ADD CONSTRAINT data_retention_policies_organization_id_sensor_key UNIQUE (organization_id, sensor);


--
-- Name: data_retention_policies data_retention_policies_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.data_retention_policies
    ADD CONSTRAINT data_retention_policies_pkey PRIMARY KEY (id);


--
-- Name: demo_readings demo_readings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.demo_readings
    ADD CONSTRAINT demo_readings_pkey PRIMARY KEY (id);


--
-- Name: device_api_keys device_api_keys_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.device_api_keys
    ADD CONSTRAINT device_api_keys_pkey PRIMARY KEY (device_id);


--
-- Name: device_health device_health_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.device_health
    ADD CONSTRAINT device_health_pkey PRIMARY KEY (id);


--
-- Name: device_metadata device_metadata_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.device_metadata
    ADD CONSTRAINT device_metadata_pkey PRIMARY KEY (device_id);


--
-- Name: device_readings device_readings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.device_readings
    ADD CONSTRAINT device_readings_pkey PRIMARY KEY (id);


--
-- Name: devices devices_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.devices
    ADD CONSTRAINT devices_pkey PRIMARY KEY (id);


--
-- Name: ehi_history ehi_history_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ehi_history
    ADD CONSTRAINT ehi_history_pkey PRIMARY KEY (id);


--
-- Name: environmental_profiles environmental_profiles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.environmental_profiles
    ADD CONSTRAINT environmental_profiles_pkey PRIMARY KEY (user_id);


--
-- Name: external_readings external_readings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.external_readings
    ADD CONSTRAINT external_readings_pkey PRIMARY KEY (id);


--
-- Name: feature_vectors feature_vectors_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.feature_vectors
    ADD CONSTRAINT feature_vectors_pkey PRIMARY KEY (id);


--
-- Name: firmware_versions firmware_versions_device_type_version_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.firmware_versions
    ADD CONSTRAINT firmware_versions_device_type_version_key UNIQUE (device_type, version);


--
-- Name: firmware_versions firmware_versions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.firmware_versions
    ADD CONSTRAINT firmware_versions_pkey PRIMARY KEY (id);


--
-- Name: global_api_keys global_api_keys_key_hash_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.global_api_keys
    ADD CONSTRAINT global_api_keys_key_hash_key UNIQUE (key_hash);


--
-- Name: global_api_keys global_api_keys_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.global_api_keys
    ADD CONSTRAINT global_api_keys_pkey PRIMARY KEY (id);


--
-- Name: global_data_sources global_data_sources_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.global_data_sources
    ADD CONSTRAINT global_data_sources_pkey PRIMARY KEY (id);


--
-- Name: model_registry model_registry_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.model_registry
    ADD CONSTRAINT model_registry_pkey PRIMARY KEY (id);


--
-- Name: notification_preferences notification_preferences_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notification_preferences
    ADD CONSTRAINT notification_preferences_pkey PRIMARY KEY (id);


--
-- Name: notification_preferences notification_preferences_user_id_channel_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notification_preferences
    ADD CONSTRAINT notification_preferences_user_id_channel_key UNIQUE (user_id, channel);


--
-- Name: notification_subscriptions notification_subscriptions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notification_subscriptions
    ADD CONSTRAINT notification_subscriptions_pkey PRIMARY KEY (id);


--
-- Name: organizations organizations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.organizations
    ADD CONSTRAINT organizations_pkey PRIMARY KEY (id);


--
-- Name: plume_events plume_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.plume_events
    ADD CONSTRAINT plume_events_pkey PRIMARY KEY (id);


--
-- Name: prediction_provenance prediction_provenance_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.prediction_provenance
    ADD CONSTRAINT prediction_provenance_pkey PRIMARY KEY (id);


--
-- Name: profile_concerns profile_concerns_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profile_concerns
    ADD CONSTRAINT profile_concerns_pkey PRIMARY KEY (id);


--
-- Name: profile_locations profile_locations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profile_locations
    ADD CONSTRAINT profile_locations_pkey PRIMARY KEY (id);


--
-- Name: raw_ingest_messages raw_ingest_messages_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.raw_ingest_messages
    ADD CONSTRAINT raw_ingest_messages_pkey PRIMARY KEY (id);


--
-- Name: research_experiments research_experiments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.research_experiments
    ADD CONSTRAINT research_experiments_pkey PRIMARY KEY (id);


--
-- Name: schema_migrations schema_migrations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.schema_migrations
    ADD CONSTRAINT schema_migrations_pkey PRIMARY KEY (version);


--
-- Name: sensor_confidence_scores sensor_confidence_scores_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sensor_confidence_scores
    ADD CONSTRAINT sensor_confidence_scores_pkey PRIMARY KEY (sensor_id);


--
-- Name: sensor_definitions sensor_definitions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sensor_definitions
    ADD CONSTRAINT sensor_definitions_pkey PRIMARY KEY (sensor_key);


--
-- Name: sensor_health_records sensor_health_records_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sensor_health_records
    ADD CONSTRAINT sensor_health_records_pkey PRIMARY KEY (id);


--
-- Name: sensor_readings sensor_readings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sensor_readings
    ADD CONSTRAINT sensor_readings_pkey PRIMARY KEY (id);


--
-- Name: sessions sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sessions
    ADD CONSTRAINT sessions_pkey PRIMARY KEY (id);


--
-- Name: shared_dashboards shared_dashboards_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.shared_dashboards
    ADD CONSTRAINT shared_dashboards_pkey PRIMARY KEY (id);


--
-- Name: support_tickets support_tickets_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.support_tickets
    ADD CONSTRAINT support_tickets_pkey PRIMARY KEY (id);


--
-- Name: team_members team_members_organization_id_user_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_members
    ADD CONSTRAINT team_members_organization_id_user_id_key UNIQUE (organization_id, user_id);


--
-- Name: team_members team_members_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_members
    ADD CONSTRAINT team_members_pkey PRIMARY KEY (id);


--
-- Name: compliance_frameworks uq_compliance_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_frameworks
    ADD CONSTRAINT uq_compliance_key UNIQUE (country, pollutant, averaging_period);


--
-- Name: global_data_sources uq_global_sources_name; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.global_data_sources
    ADD CONSTRAINT uq_global_sources_name UNIQUE (name);


--
-- Name: virtual_sensors uq_virtual_sensors_src_cell; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.virtual_sensors
    ADD CONSTRAINT uq_virtual_sensors_src_cell UNIQUE (source_type, grid_cell);


--
-- Name: user_notifications user_notifications_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_notifications
    ADD CONSTRAINT user_notifications_pkey PRIMARY KEY (id);


--
-- Name: user_notifications user_notifications_user_id_dedupe_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_notifications
    ADD CONSTRAINT user_notifications_user_id_dedupe_key_key UNIQUE (user_id, dedupe_key);


--
-- Name: users users_email_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_email_key UNIQUE (email);


--
-- Name: users users_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);


--
-- Name: virtual_sensor_research virtual_sensor_research_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.virtual_sensor_research
    ADD CONSTRAINT virtual_sensor_research_pkey PRIMARY KEY (id);


--
-- Name: virtual_sensors virtual_sensors_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.virtual_sensors
    ADD CONSTRAINT virtual_sensors_pkey PRIMARY KEY (id);


--
-- Name: wind_trajectories wind_trajectories_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.wind_trajectories
    ADD CONSTRAINT wind_trajectories_pkey PRIMARY KEY (id);


--
-- Name: idx_actuator_commands_org; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_actuator_commands_org ON public.actuator_commands USING btree (organization_id, created_at DESC);


--
-- Name: idx_advanced_alert_rules_org; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_advanced_alert_rules_org ON public.advanced_alert_rules USING btree (organization_id, enabled);


--
-- Name: idx_agri_assessment_versions_field; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_agri_assessment_versions_field ON public.agri_assessment_versions USING btree (field_id);


--
-- Name: idx_agri_assessment_versions_generated; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_agri_assessment_versions_generated ON public.agri_assessment_versions USING btree (generated_at DESC);


--
-- Name: idx_agri_assign_device; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_agri_assign_device ON public.agri_field_sensor_assignments USING btree (device_id, assigned_at DESC);


--
-- Name: idx_agri_assign_field; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_agri_assign_field ON public.agri_field_sensor_assignments USING btree (field_id);


--
-- Name: idx_agri_assign_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_agri_assign_status ON public.agri_field_sensor_assignments USING btree (status);


--
-- Name: idx_agri_crop_seasons_field; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_agri_crop_seasons_field ON public.agri_crop_seasons USING btree (field_id);


--
-- Name: idx_agri_field_index_acq; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_agri_field_index_acq ON public.agri_field_index_observations USING btree (acquisition_id);


--
-- Name: idx_agri_field_index_field; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_agri_field_index_field ON public.agri_field_index_observations USING btree (field_id);


--
-- Name: idx_agri_fields_farm; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_agri_fields_farm ON public.agri_fields USING btree (farm_id);


--
-- Name: idx_agri_jobs_field; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_agri_jobs_field ON public.agri_processing_jobs USING btree (field_id);


--
-- Name: idx_agri_jobs_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_agri_jobs_status ON public.agri_processing_jobs USING btree (status, created_at);


--
-- Name: idx_agri_mgmt_events_field; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_agri_mgmt_events_field ON public.agri_management_events USING btree (field_id);


--
-- Name: idx_agri_sat_acq_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_agri_sat_acq_date ON public.agri_satellite_acquisitions USING btree (acquisition_date);


--
-- Name: idx_agri_wapor_field; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_agri_wapor_field ON public.agri_wapor_observations USING btree (field_id);


--
-- Name: idx_agri_wapor_period; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_agri_wapor_period ON public.agri_wapor_observations USING btree (mapset_code, period_start);


--
-- Name: idx_ai_conversations_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ai_conversations_user ON public.ai_conversations USING btree (user_id, updated_at DESC);


--
-- Name: idx_ai_messages_conversation; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ai_messages_conversation ON public.ai_messages USING btree (conversation_id, created_at);


--
-- Name: idx_alert_history_rule; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_alert_history_rule ON public.alert_history USING btree (alert_rule_id, triggered_at DESC);


--
-- Name: idx_alert_history_severity; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_alert_history_severity ON public.alert_history USING btree (severity, acknowledged, triggered_at DESC);


--
-- Name: idx_alert_history_stats; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_alert_history_stats ON public.alert_history USING btree (acknowledged, severity, triggered_at);


--
-- Name: idx_alert_rules_org; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_alert_rules_org ON public.alert_rules USING btree (organization_id, enabled);


--
-- Name: idx_alerts_acknowledged; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_alerts_acknowledged ON public.alerts USING btree (acknowledged, created_at DESC);


--
-- Name: idx_alerts_device; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_alerts_device ON public.alerts USING btree (device_id, created_at DESC);


--
-- Name: idx_audit_logs_resource; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_audit_logs_resource ON public.audit_logs USING btree (resource_type, resource_id);


--
-- Name: idx_audit_logs_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_audit_logs_user ON public.audit_logs USING btree (user_id, created_at DESC);


--
-- Name: idx_automation_logs_ts; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_automation_logs_ts ON public.automation_logs USING btree ("timestamp" DESC);


--
-- Name: idx_calibration_experiments_sensor; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_calibration_experiments_sensor ON public.calibration_experiments USING btree (sensor_id, status);


--
-- Name: idx_compliance_country; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_compliance_country ON public.compliance_frameworks USING btree (country, pollutant);


--
-- Name: idx_data_quality_sensor; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_data_quality_sensor ON public.data_quality_assessments USING btree (sensor_id, assessed_at DESC);


--
-- Name: idx_data_retention_org; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_data_retention_org ON public.data_retention_policies USING btree (organization_id);


--
-- Name: idx_device_health_device_ts; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_device_health_device_ts ON public.device_health USING btree (device_id, recorded_at DESC);


--
-- Name: idx_device_metadata_tags; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_device_metadata_tags ON public.device_metadata USING gin (tags);


--
-- Name: idx_device_readings_device_ts; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_device_readings_device_ts ON public.device_readings USING btree (device_id, recorded_at DESC);


--
-- Name: idx_devices_org_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_devices_org_status ON public.devices USING btree (organization_id, status);


--
-- Name: idx_ehi_history_device_ts; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ehi_history_device_ts ON public.ehi_history USING btree (device_id, recorded_at DESC);


--
-- Name: idx_ext_readings_observed; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ext_readings_observed ON public.external_readings USING btree (source_type, observed_at DESC);


--
-- Name: idx_ext_readings_scope; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ext_readings_scope ON public.external_readings USING btree (geo_scope);


--
-- Name: idx_ext_readings_source_ts; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ext_readings_source_ts ON public.external_readings USING btree (source_type, "timestamp" DESC);


--
-- Name: idx_ext_readings_vsensor; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ext_readings_vsensor ON public.external_readings USING btree (virtual_sensor_id, "timestamp" DESC);


--
-- Name: idx_feature_vectors_gt; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_feature_vectors_gt ON public.feature_vectors USING btree (feature_group, ts);


--
-- Name: idx_feature_vectors_xy; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_feature_vectors_xy ON public.feature_vectors USING btree (latitude, longitude);


--
-- Name: idx_firmware_type; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_firmware_type ON public.firmware_versions USING btree (device_type, version);


--
-- Name: idx_model_registry_target; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_model_registry_target ON public.model_registry USING btree (target_variable, status);


--
-- Name: idx_notification_subscriptions_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_notification_subscriptions_user ON public.notification_subscriptions USING btree (user_id, enabled);


--
-- Name: idx_plume_events_ts; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_plume_events_ts ON public.plume_events USING btree (detected_at DESC);


--
-- Name: idx_prediction_provenance_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_prediction_provenance_created ON public.prediction_provenance USING btree (created_at DESC);


--
-- Name: idx_prediction_provenance_model; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_prediction_provenance_model ON public.prediction_provenance USING btree (model_id, created_at DESC);


--
-- Name: idx_profile_concerns_location; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_profile_concerns_location ON public.profile_concerns USING btree (location_id);


--
-- Name: idx_profile_locations_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_profile_locations_user ON public.profile_locations USING btree (user_id, active);


--
-- Name: idx_raw_ingest_device_received; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_raw_ingest_device_received ON public.raw_ingest_messages USING btree (device_id, received_at DESC);


--
-- Name: idx_raw_ingest_message_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_raw_ingest_message_id ON public.raw_ingest_messages USING btree (message_id);


--
-- Name: idx_raw_ingest_status_received; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_raw_ingest_status_received ON public.raw_ingest_messages USING btree (validation_status, received_at DESC);


--
-- Name: idx_research_experiments_org; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_research_experiments_org ON public.research_experiments USING btree (org_id, status);


--
-- Name: idx_sensor_health_sensor; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_sensor_health_sensor ON public.sensor_health_records USING btree (sensor_id, assessed_at DESC);


--
-- Name: idx_sensor_readings_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_sensor_readings_created ON public.sensor_readings USING btree (created_at DESC);


--
-- Name: idx_sensor_readings_device_event; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_sensor_readings_device_event ON public.sensor_readings USING btree (device_id, event_ts DESC);


--
-- Name: idx_sensor_readings_device_ts; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_sensor_readings_device_ts ON public.sensor_readings USING btree (device_id, created_at DESC);


--
-- Name: idx_sensor_readings_event_ts; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_sensor_readings_event_ts ON public.sensor_readings USING btree (event_ts DESC);


--
-- Name: idx_sensor_readings_org_event; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_sensor_readings_org_event ON public.sensor_readings USING btree (organization_id, event_ts DESC);


--
-- Name: idx_sensor_readings_sensors_gin; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_sensor_readings_sensors_gin ON public.sensor_readings USING gin (sensors);


--
-- Name: idx_sessions_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_sessions_user ON public.sessions USING btree (user_id, revoked);


--
-- Name: idx_sources_active; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_sources_active ON public.global_data_sources USING btree (active, priority);


--
-- Name: idx_user_notifications_event; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_user_notifications_event ON public.user_notifications USING btree (event_ts DESC);


--
-- Name: idx_user_notifications_inbox; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_user_notifications_inbox ON public.user_notifications USING btree (user_id, status, created_at DESC);


--
-- Name: idx_users_email; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_users_email ON public.users USING btree (email);


--
-- Name: idx_users_org; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_users_org ON public.users USING btree (organization_id);


--
-- Name: idx_virtual_sensor_research_target; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_virtual_sensor_research_target ON public.virtual_sensor_research USING btree (target_variable, org_id);


--
-- Name: idx_vsensors_grid; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_vsensors_grid ON public.virtual_sensors USING btree (grid_cell, source_type);


--
-- Name: idx_wind_trajectories_ts; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_wind_trajectories_ts ON public.wind_trajectories USING btree (forecasted_at DESC);


--
-- Name: uq_agri_assign_active_device; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_agri_assign_active_device ON public.agri_field_sensor_assignments USING btree (device_id) WHERE ((status)::text = 'active'::text);


--
-- Name: uq_agri_av_field_fingerprint; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_agri_av_field_fingerprint ON public.agri_assessment_versions USING btree (field_id, fingerprint) WHERE (fingerprint IS NOT NULL);


--
-- Name: uq_profile_primary_location; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_profile_primary_location ON public.profile_locations USING btree (user_id) WHERE is_primary;


--
-- Name: uq_sensor_readings_device_message; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_sensor_readings_device_message ON public.sensor_readings USING btree (device_id, message_id) WHERE (message_id IS NOT NULL);


--
-- Name: agri_annual_summaries agri_annual_summaries_field_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agri_annual_summaries
    ADD CONSTRAINT agri_annual_summaries_field_id_fkey FOREIGN KEY (field_id) REFERENCES public.agri_fields(id) ON DELETE CASCADE;


--
-- Name: agri_assessment_versions agri_assessment_versions_field_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agri_assessment_versions
    ADD CONSTRAINT agri_assessment_versions_field_id_fkey FOREIGN KEY (field_id) REFERENCES public.agri_fields(id) ON DELETE CASCADE;


--
-- Name: agri_crop_seasons agri_crop_seasons_field_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agri_crop_seasons
    ADD CONSTRAINT agri_crop_seasons_field_id_fkey FOREIGN KEY (field_id) REFERENCES public.agri_fields(id) ON DELETE CASCADE;


--
-- Name: agri_field_index_observations agri_field_index_observations_acquisition_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agri_field_index_observations
    ADD CONSTRAINT agri_field_index_observations_acquisition_id_fkey FOREIGN KEY (acquisition_id) REFERENCES public.agri_satellite_acquisitions(id) ON DELETE CASCADE;


--
-- Name: agri_field_index_observations agri_field_index_observations_field_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agri_field_index_observations
    ADD CONSTRAINT agri_field_index_observations_field_id_fkey FOREIGN KEY (field_id) REFERENCES public.agri_fields(id) ON DELETE CASCADE;


--
-- Name: agri_field_sensor_assignments agri_field_sensor_assignments_field_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agri_field_sensor_assignments
    ADD CONSTRAINT agri_field_sensor_assignments_field_id_fkey FOREIGN KEY (field_id) REFERENCES public.agri_fields(id) ON DELETE CASCADE;


--
-- Name: agri_fields agri_fields_farm_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agri_fields
    ADD CONSTRAINT agri_fields_farm_id_fkey FOREIGN KEY (farm_id) REFERENCES public.agri_farms(id) ON DELETE CASCADE;


--
-- Name: agri_forecast_runs agri_forecast_runs_field_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agri_forecast_runs
    ADD CONSTRAINT agri_forecast_runs_field_id_fkey FOREIGN KEY (field_id) REFERENCES public.agri_fields(id) ON DELETE CASCADE;


--
-- Name: agri_forecast_values agri_forecast_values_run_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agri_forecast_values
    ADD CONSTRAINT agri_forecast_values_run_id_fkey FOREIGN KEY (run_id) REFERENCES public.agri_forecast_runs(id) ON DELETE CASCADE;


--
-- Name: agri_management_events agri_management_events_field_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agri_management_events
    ADD CONSTRAINT agri_management_events_field_id_fkey FOREIGN KEY (field_id) REFERENCES public.agri_fields(id) ON DELETE CASCADE;


--
-- Name: agri_processing_jobs agri_processing_jobs_acquisition_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agri_processing_jobs
    ADD CONSTRAINT agri_processing_jobs_acquisition_id_fkey FOREIGN KEY (acquisition_id) REFERENCES public.agri_satellite_acquisitions(id) ON DELETE CASCADE;


--
-- Name: agri_processing_jobs agri_processing_jobs_field_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agri_processing_jobs
    ADD CONSTRAINT agri_processing_jobs_field_id_fkey FOREIGN KEY (field_id) REFERENCES public.agri_fields(id) ON DELETE CASCADE;


--
-- Name: agri_sim_daily agri_sim_daily_run_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agri_sim_daily
    ADD CONSTRAINT agri_sim_daily_run_id_fkey FOREIGN KEY (run_id) REFERENCES public.agri_sim_runs(id) ON DELETE CASCADE;


--
-- Name: agri_sim_runs agri_sim_runs_field_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agri_sim_runs
    ADD CONSTRAINT agri_sim_runs_field_id_fkey FOREIGN KEY (field_id) REFERENCES public.agri_fields(id) ON DELETE CASCADE;


--
-- Name: agri_wapor_observations agri_wapor_observations_field_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agri_wapor_observations
    ADD CONSTRAINT agri_wapor_observations_field_id_fkey FOREIGN KEY (field_id) REFERENCES public.agri_fields(id) ON DELETE CASCADE;


--
-- Name: ai_messages ai_messages_conversation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ai_messages
    ADD CONSTRAINT ai_messages_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES public.ai_conversations(id) ON DELETE CASCADE;


--
-- Name: device_health device_health_device_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.device_health
    ADD CONSTRAINT device_health_device_id_fkey FOREIGN KEY (device_id) REFERENCES public.devices(id) ON DELETE CASCADE;


--
-- Name: external_readings external_readings_virtual_sensor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.external_readings
    ADD CONSTRAINT external_readings_virtual_sensor_id_fkey FOREIGN KEY (virtual_sensor_id) REFERENCES public.virtual_sensors(id) ON DELETE SET NULL;


--
-- Name: notification_subscriptions notification_subscriptions_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notification_subscriptions
    ADD CONSTRAINT notification_subscriptions_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.profile_locations(id) ON DELETE CASCADE;


--
-- Name: profile_concerns profile_concerns_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profile_concerns
    ADD CONSTRAINT profile_concerns_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.profile_locations(id) ON DELETE CASCADE;


--
-- Name: profile_locations profile_locations_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profile_locations
    ADD CONSTRAINT profile_locations_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.environmental_profiles(user_id) ON DELETE CASCADE;


--
-- Name: team_members team_members_organization_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_members
    ADD CONSTRAINT team_members_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id);


--
-- Name: user_notifications user_notifications_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_notifications
    ADD CONSTRAINT user_notifications_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.profile_locations(id) ON DELETE SET NULL;


--
-- Name: user_notifications user_notifications_subscription_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_notifications
    ADD CONSTRAINT user_notifications_subscription_id_fkey FOREIGN KEY (subscription_id) REFERENCES public.notification_subscriptions(id) ON DELETE SET NULL;


--
-- Name: virtual_sensor_research virtual_sensor_research_model_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.virtual_sensor_research
    ADD CONSTRAINT virtual_sensor_research_model_id_fkey FOREIGN KEY (model_id) REFERENCES public.model_registry(id);


--
-- PostgreSQL database dump complete
--

