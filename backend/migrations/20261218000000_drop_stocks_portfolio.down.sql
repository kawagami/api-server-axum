-- 還原股票追蹤與投資組合的資料表結構與權限（資料不可還原）
CREATE TABLE public.portfolio (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    member_id bigint NOT NULL,
    stock_code text NOT NULL,
    buy_date date NOT NULL,
    cost_per_share double precision NOT NULL,
    shares bigint NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.stock_buyback_periods (
    id integer NOT NULL,
    stock_no character varying(10) NOT NULL,
    start_date date NOT NULL,
    end_date date NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    start_price_unavailable_at timestamp with time zone
);

COMMENT ON TABLE public.stock_buyback_periods IS '執行庫藏股的股票代號與期間資訊';

COMMENT ON COLUMN public.stock_buyback_periods.id IS '主鍵';

COMMENT ON COLUMN public.stock_buyback_periods.stock_no IS '股票代號';

COMMENT ON COLUMN public.stock_buyback_periods.start_date IS '庫藏股起始日期（西元）';

COMMENT ON COLUMN public.stock_buyback_periods.end_date IS '庫藏股結束日期（西元）';

COMMENT ON COLUMN public.stock_buyback_periods.created_at IS '建立時間';

CREATE SEQUENCE public.stock_buyback_periods_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.stock_buyback_periods_id_seq OWNED BY public.stock_buyback_periods.id;

CREATE TABLE public.stock_changes (
    id integer NOT NULL,
    stock_no text NOT NULL,
    start_date date NOT NULL,
    end_date date NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    stock_name text,
    start_price double precision,
    end_price double precision,
    change double precision,
    created_at timestamp with time zone DEFAULT '2026-07-02 12:58:44.098125+00'::timestamp with time zone,
    updated_at timestamp with time zone DEFAULT '2026-07-02 12:58:44.098125+00'::timestamp with time zone
);

CREATE SEQUENCE public.stock_changes_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.stock_changes_id_seq OWNED BY public.stock_changes.id;

CREATE TABLE public.stock_closing_prices (
    id integer NOT NULL,
    stock_no text NOT NULL,
    date date NOT NULL,
    close_price double precision NOT NULL,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);

CREATE SEQUENCE public.stock_closing_prices_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.stock_closing_prices_id_seq OWNED BY public.stock_closing_prices.id;

CREATE TABLE public.stock_day_all (
    id integer NOT NULL,
    trade_date date NOT NULL,
    stock_code text NOT NULL,
    stock_name text NOT NULL,
    trade_volume bigint,
    trade_amount bigint,
    open_price numeric(10,2),
    high_price numeric(10,2),
    low_price numeric(10,2),
    close_price numeric(10,2),
    price_change numeric(10,2),
    transaction_count integer
);

CREATE SEQUENCE public.stock_day_all_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.stock_day_all_id_seq OWNED BY public.stock_day_all.id;

CREATE TABLE public.stock_ex_rights (
    stock_no text NOT NULL,
    ex_date date NOT NULL,
    close_before double precision DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    ref_price double precision NOT NULL
);

CREATE TABLE public.stock_ex_rights_checked (
    stock_no text NOT NULL,
    from_date date NOT NULL,
    checked_at timestamp with time zone DEFAULT now() NOT NULL,
    covered_until date NOT NULL
);

ALTER TABLE ONLY public.stock_buyback_periods ALTER COLUMN id SET DEFAULT nextval('public.stock_buyback_periods_id_seq'::regclass);

ALTER TABLE ONLY public.stock_changes ALTER COLUMN id SET DEFAULT nextval('public.stock_changes_id_seq'::regclass);

ALTER TABLE ONLY public.stock_closing_prices ALTER COLUMN id SET DEFAULT nextval('public.stock_closing_prices_id_seq'::regclass);

ALTER TABLE ONLY public.stock_day_all ALTER COLUMN id SET DEFAULT nextval('public.stock_day_all_id_seq'::regclass);

ALTER TABLE ONLY public.portfolio
    ADD CONSTRAINT portfolio_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.stock_buyback_periods
    ADD CONSTRAINT stock_buyback_periods_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.stock_buyback_periods
    ADD CONSTRAINT stock_buyback_periods_stock_no_start_date_key UNIQUE (stock_no, start_date);

ALTER TABLE ONLY public.stock_changes
    ADD CONSTRAINT stock_changes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.stock_changes
    ADD CONSTRAINT stock_changes_stock_no_start_date_key UNIQUE (stock_no, start_date);

ALTER TABLE ONLY public.stock_closing_prices
    ADD CONSTRAINT stock_closing_prices_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.stock_day_all
    ADD CONSTRAINT stock_day_all_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.stock_day_all
    ADD CONSTRAINT stock_day_all_trade_date_stock_code_key UNIQUE (trade_date, stock_code);

ALTER TABLE ONLY public.stock_ex_rights_checked
    ADD CONSTRAINT stock_ex_rights_checked_pkey PRIMARY KEY (stock_no, from_date);

ALTER TABLE ONLY public.stock_ex_rights
    ADD CONSTRAINT stock_ex_rights_pkey PRIMARY KEY (stock_no, ex_date);

CREATE INDEX idx_stock_buyback_periods_end_date ON public.stock_buyback_periods USING btree (end_date);

CREATE INDEX idx_stock_buyback_periods_start_date ON public.stock_buyback_periods USING btree (start_date);

CREATE INDEX idx_stock_changes_status ON public.stock_changes USING btree (status);

CREATE UNIQUE INDEX idx_stock_closing_prices_stock_date ON public.stock_closing_prices USING btree (stock_no, date);

CREATE INDEX idx_stock_day_all_stock_code_trade_date ON public.stock_day_all USING btree (stock_code, trade_date DESC);

INSERT INTO public.permissions (id, resource, action, description) VALUES
    (12, 'stock', 'read', '讀取股票資料'),
    (14, 'stock', 'update', '更新股票資料')
ON CONFLICT (id) DO NOTHING;
